const status = document.querySelector("#status");
const instrument = document.querySelector("#instrument");
const vocalSelect = document.querySelector("#vocal-select");
const keyboard = document.querySelector("#keyboard");
const volume = document.querySelector("#volume");
const wave = document.querySelector("#wave");
const brush = wave.getContext("2d");
const banks = [
  ["Vocals", "qwertyuiop", []],
  ["Drums", "asdfghjkl", ["kick", "snare", "clap", "closed-hat", "open-hat", "808", "rim", "shaker", "crash"]],
  ["Effects", "zxcvbnm", ["impact", "sweep", "downlifter", "reverb-swell", "riser", "sub-drop", "ambience"]],
];
const pads = {};
const voices = new Set();
let audio, master, presetReady;
let recording, slices, peaks;
let loadId = 0;
let playingSlice = null;
let vocalSource = null;
let vocalRequest = 0;
let animationFrame;

for (const [bank, keys, names] of banks) {
  const section = document.createElement("section");
  section.className = "bank bank--" + bank.toLowerCase();
  const heading = document.createElement("h2");
  heading.textContent = bank.toLowerCase();
  const row = document.createElement("div");
  row.className = "bank__pads";
  row.style.setProperty("--keys", keys.length);

  for (const [index, key] of Array.from(keys).entries()) {
    const name = names[index];
    const button = document.createElement("button");
    button.className = "pad";
    button.type = "button";
    const letter = document.createElement("strong");
    letter.textContent = key;
    const caption = document.createElement("span");
    caption.textContent = name ? name.replaceAll("-", " ") : String(index + 1).padStart(2, "0");
    button.setAttribute("aria-label", letter.textContent + " · " + (name ? caption.textContent : "vocal slice " + (index + 1)));
    button.append(letter, caption);
    button.addEventListener("click", () => playPad(key));
    pads[key] = { button, index, path: name ? "audio/" + key + "-" + name + ".wav" : null };
    row.append(button);
  }
  section.append(heading, row);
  keyboard.append(section);
}

function setupAudio() {
  if (!audio) {
    audio = new AudioContext({ latencyHint: "interactive" });
    master = audio.createGain();
    master.gain.value = Number(volume.value);
    master.connect(audio.destination);
  }
}

function loadPresets() {
  if (!presetReady) {
    const presets = Object.values(pads).filter(pad => pad.path);
    presetReady = Promise.all(presets.map(async pad => {
      if (pad.buffer) return;
      try {
        pad.buffer = await loadSample(pad.path);
      } catch {
        return pad.path;
      }
    })).then(results => {
      const missing = results.filter(Boolean).length;
      if (missing) presetReady = null;
      return missing;
    });
  }
  return presetReady;
}

async function loadSample(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error("couldn’t load " + path);
  return audio.decodeAudioData(await response.arrayBuffer());
}

// Summarize the vocal bank for the waveform.
function analyze(buffer) {
  const channel = buffer.getChannelData(0);
  const bins = Math.min(1200, channel.length);
  const result = [];
  for (let i = 0; i < bins; i++) {
    const start = Math.floor(i * channel.length / bins);
    const end = Math.floor((i + 1) * channel.length / bins);
    const step = Math.max(1, Math.floor((end - start) / 180));
    let peak = 0;
    for (let j = start; j < end; j += step) {
      peak = Math.max(peak, Math.abs(channel[j]));
    }
    result.push(peak);
  }
  return result;
}

function drawWave() {
  const { width, height } = wave;
  brush.clearRect(0, 0, width, height);
  const middle = height / 2;
  const unit = width / peaks.length;
  brush.fillStyle = "#c2c6d0";
  const maxPeak = Math.max(.05, ...peaks);
  peaks.forEach((peak, i) => {
    const amplitude = Math.max(1, peak / maxPeak * (middle - 19));
    brush.fillRect(i * unit, middle - amplitude + 6, Math.max(1, unit * .82), amplitude * 2);
  });
  for (let i = 0; i < 10; i++) {
    const x = slices[i] / recording.duration * width;
    brush.fillStyle = "#696f7d";
    brush.fillRect(x, 0, 1, height);
    brush.fillStyle = "#eeeff3";
    brush.font = '17px "Eurostile Extended", Arial, sans-serif';
    brush.fillText("qwertyuiop"[i], x + 7, 20);
  }
  if (playingSlice) {
    const elapsed = audio.currentTime - playingSlice.started;
    const position = playingSlice.start + elapsed;
    if (position < playingSlice.end) {
      brush.fillStyle = "#ffffff";
      brush.fillRect(position / recording.duration * width, 0, 2, height);
      animationFrame = requestAnimationFrame(drawWave);
    } else {
      playingSlice = null;
    }
  }
}

function stopVoices() {
  vocalRequest++;
  vocalSource = null;
  for (const source of voices) source.stop();
  voices.clear();
  playingSlice = null;
  cancelAnimationFrame(animationFrame);
}

async function loadRecording(preset) {
  if (location.protocol === "file:") {
    status.textContent = "open this version through github pages or a local web server to load audio.";
    return;
  }
  const job = ++loadId;
  status.textContent = "loading " + preset.name + "…";
  try {
    setupAudio();
    const presets = loadPresets();
    const buffer = await loadSample(preset.path);
    const missing = await presets;
    if (job !== loadId) return;
    stopVoices();
    recording = buffer;
    peaks = analyze(buffer);
    slices = preset.cuts;
    instrument.hidden = false;
    drawWave();
    status.textContent = preset.name + " · 10 vocal chops ready";
    if (missing) status.textContent += " · some presets could not load.";
  } catch {
    if (job === loadId) status.textContent = "couldn’t load " + preset.path + ". check that the audio folder is uploaded beside index.html.";
  }
}

async function playPad(key) {
  const pad = pads[key];
  if (!pad || instrument.hidden) return;
  const currentRecording = recording;
  const request = pad.path ? null : ++vocalRequest;
  if (audio.state !== "running") await audio.resume();
  if (currentRecording !== recording || (request !== null && request !== vocalRequest)) return;
  const buffer = pad.path ? pad.buffer : recording;
  if (!buffer) return;

  const source = audio.createBufferSource();
  const envelope = audio.createGain();
  source.buffer = buffer;
  source.connect(envelope).connect(master);
  const start = pad.path ? 0 : slices[pad.index];
  const end = pad.path ? buffer.duration : slices[pad.index + 1];
  const duration = end - start;
  const now = audio.currentTime;
  const fade = Math.min(.002, duration / 4);
  const gain = pad.path ? .45 : .8;
  envelope.gain.setValueAtTime(0, now);
  envelope.gain.linearRampToValueAtTime(gain, now + fade);
  envelope.gain.setValueAtTime(gain, now + duration - fade);
  envelope.gain.linearRampToValueAtTime(0, now + duration);
  voices.add(source);
  source.addEventListener("ended", () => {
    voices.delete(source);
    if (vocalSource === source) vocalSource = null;
    source.disconnect();
    envelope.disconnect();
  }, { once: true });
  if (!pad.path) {
    if (vocalSource) vocalSource.stop(now);
    vocalSource = source;
  }
  source.start(now, start, duration);

  flashPad(pad);
  if (!pad.path) {
    cancelAnimationFrame(animationFrame);
    playingSlice = { start, end, started: now };
    drawWave();
  }
}

function flashPad(pad) {
  pad.button.classList.add("pad--hit");
  clearTimeout(pad.flash);
  pad.flash = setTimeout(() => pad.button.classList.remove("pad--hit"), 350);
}

if (vocalPresets.length) {
  document.querySelector("#vocal-picker").hidden = false;
  const prompt = new Option("select a vocal", "", true, true);
  prompt.disabled = true;
  vocalSelect.add(prompt);
  for (const [index, preset] of vocalPresets.entries()) {
    vocalSelect.add(new Option(preset.name, index));
  }
  vocalSelect.addEventListener("change", () => {
    if (vocalSelect.value !== "") loadRecording(vocalPresets[Number(vocalSelect.value)]);
  });
  for (const [id, direction] of [["vocal-previous", -1], ["vocal-next", 1]]) {
    document.querySelector("#" + id).addEventListener("click", () => {
      const current = vocalSelect.value === "" ? (direction > 0 ? -1 : 0) : Number(vocalSelect.value);
      const index = (current + direction + vocalPresets.length) % vocalPresets.length;
      vocalSelect.value = index;
      loadRecording(vocalPresets[index]);
    });
  }
  vocalSelect.value = "0";
  loadRecording(vocalPresets[0]);
}


document.addEventListener("keydown", event => {
  if (event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.target.matches("input:not([type=range]), textarea, [contenteditable]")) return;
  playPad(event.key.toLowerCase());
});
volume.addEventListener("input", () => {
  if (master) master.gain.value = Number(volume.value);
});
