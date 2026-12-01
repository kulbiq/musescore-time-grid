"use strict";
// A recording, opened as a source:
//   { kind, sampleRate, duration (s), channels, read(from, to) -> mono Float32Array of samples [from, to) }
// Samples outside the recording read as silence. WAV and MP3 are read piece by piece (wav.js, mp3.js),
// anything else the browser can decode is decoded whole.

async function openSource(file) {
  return (await wavSource(file)) || (await mp3Source(file)) || decodedSource(file);
}

// The browser decodes encoded audio at the given sample rate and mixes it down to one channel.
async function decodeMono(arrayBuffer, rate) {
  const buf = await new OfflineAudioContext(1, 1, rate).decodeAudioData(arrayBuffer);
  const mono = new Float32Array(buf.length);
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < d.length; i++) mono[i] += d[i] / buf.numberOfChannels;
  }
  mono.channels = buf.numberOfChannels;
  return mono;
}

// ponytail: whole-file decode (FLAC, OGG, M4A...): a 90-minute stereo file peaks near 3 GB in Chrome;
// index their frames like mp3.js if long files in these formats matter.
async function decodedSource(file) {
  const rate = 44100, mono = await decodeMono(await file.arrayBuffer(), rate);
  return {
    kind: "decoded", sampleRate: rate, duration: mono.length / rate, channels: mono.channels,
    async read(from, to) {
      const out = new Float32Array(to - from), a = Math.max(from, 0), b = Math.min(to, mono.length);
      if (b > a) out.set(mono.subarray(a, b), a - from);
      return out;
    }
  };
}
