// Test recordings: a quiet 440 Hz tone with short loud clicks at known times, so a picture of it
// shows the clicks in pixel columns that can be worked out exactly.
import { execFileSync } from "node:child_process";

export const RATE = 44100, SECONDS = 10, CLICKS = [1, 2, 3.5];
const CLICK_SAMPLES = 20;

// The recording as a PCM WAV file's bytes.
export function clickWav({ channels = 2, bits = 16 } = {}) {
  const frames = RATE * SECONDS, width = bits / 8, block = channels * width, size = frames * block;
  const wav = Buffer.alloc(44 + size);
  wav.write("RIFF", 0); wav.writeUInt32LE(36 + size, 4); wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(channels, 22); wav.writeUInt32LE(RATE, 24);
  wav.writeUInt32LE(RATE * block, 28); wav.writeUInt16LE(block, 32); wav.writeUInt16LE(bits, 34);
  wav.write("data", 36); wav.writeUInt32LE(size, 40);
  for (let i = 0; i < frames; i++) {
    const v = Math.round(sampleAt(i) * (2 ** (bits - 1) - 1));
    for (let c = 0; c < channels; c++) wav.writeIntLE(v, 44 + i * block + c * width, width);
  }
  return wav;
}

export function sampleAt(i) {
  const click = CLICKS.some(c => i >= c * RATE && i < c * RATE + CLICK_SAMPLES);
  return click ? 0.9 : 0.1 * Math.sin(2 * Math.PI * 440 * i / RATE);
}

// The columns the clicks fall in, for a picture of t0..t1 seconds that is `width` pixels wide.
// Rounded: test ranges put each click at the start of a column, which floating point may miss by a hair.
export function clickColumns(t0, t1, width) {
  return CLICKS.filter(c => c > t0 && c < t1).map(c => Math.round((c - t0) / (t1 - t0) * width));
}

// The pictures the click checks draw: whole seconds 0-5, and 1.9-3.6 s, both 5 ms per pixel.
export const CLICK_RANGES = [[0, 5, 1000], [1.9, 3.6, 340]];
export const CLICK_PICTURE = { H: 200, palette: "ink", scale: "linear", fmin: 4000, fmax: 10000, top: -10, range: 70, fft: 1024, gain: 0 };
// The row whose alpha shows a click: high in the waveform only clicks reach, mid-band in the spectrogram.
export const CLICK_ROW = { waveform: 30, spectrogram: 100 };

// Columns where a level is a local peak above half, from level(i) in 0..255.
export function peaks(width, level) {
  const found = [];
  for (let i = 1; i < width - 1; i++) {
    if (level(i) > 100 && level(i) >= level(i - 1) && level(i) > level(i + 1)) found.push(i);
  }
  return found;
}

// The same recording in other formats, made by ffmpeg from the WAV at src.
export const ENCODINGS = {
  "clicks24.wav": ["-c:a", "pcm_s24le"],
  "cbr.mp3": ["-c:a", "libmp3lame", "-b:a", "192k"],
  "vbr48.mp3": ["-ar", "48000", "-c:a", "libmp3lame", "-q:a", "2"],
  "noxing.mp3": ["-c:a", "libmp3lame", "-b:a", "192k", "-write_xing", "0"],
  "id3.mp3": ["-metadata", "title=T", "-c:a", "libmp3lame", "-b:a", "192k"],
  "clicks.flac": ["-c:a", "flac"],
};

export function encode(src, dst, args) {
  execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-i", src, ...args, dst]);
}
