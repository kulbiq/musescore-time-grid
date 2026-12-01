"use strict";
// MP3 recordings: the frame headers are indexed once, every read() decodes just the frames it needs,
// so a 90-minute file opens in milliseconds instead of decoding to gigabytes.
//
// A decoded run of frames comes out late by the encoder's delay (from the LAME tag, 576 when there
// is none) plus the decoder's 529 samples. Measured in Chrome against the same audio as WAV: the
// same sample, for constant and variable bitrate, 44.1 and 48 kHz, with and without ID3 and Xing.

const MP3_DECODER_DELAY = 529;
const MP3_PRE_ROLL = 3;   // frames decoded before the wanted ones: the bit reservoir and the delay reach back into them
const MP3_BITRATES = {
  1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],   // MPEG-1 Layer III, kbit/s
  2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],       // MPEG-2 and 2.5 Layer III
};

// The frames of an MPEG-1/2/2.5 Layer III file in bytes b:
// { offsets (one past the last frame's end at the end), rate, samplesPerFrame, channels,
//   first: the first frame with audio, delay: samples the audio comes out late }, or null.
function mp3Index(b) {
  let p = 0;
  if (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) p = 10 + ((b[6] << 21) | (b[7] << 14) | (b[8] << 7) | b[9]);   // ID3v2
  const offsets = [];
  let rate = 0, samplesPerFrame = 0, channels = 0;
  while (p + 4 <= b.length) {
    const ver = (b[p + 1] >> 3) & 3, layer = (b[p + 1] >> 1) & 3, bri = b[p + 2] >> 4, sri = (b[p + 2] >> 2) & 3;
    if (b[p] !== 0xFF || (b[p + 1] & 0xE0) !== 0xE0 || ver === 1 || layer !== 1 || bri === 0 || bri === 15 || sri === 3) {
      if (offsets.length > 0 && offsets.length < 3) offsets.length = 0;   // a false sync in a tag or junk, start over
      p++;
      continue;
    }
    const mpeg1 = ver === 3, sr = [44100, 48000, 32000][sri] / (mpeg1 ? 1 : ver === 2 ? 2 : 4);
    if (rate && sr !== rate) { p++; continue; }
    rate = sr; samplesPerFrame = mpeg1 ? 1152 : 576; channels = (b[p + 3] >> 6) === 3 ? 1 : 2;
    offsets.push(p);
    p += Math.floor((mpeg1 ? 144 : 72) * MP3_BITRATES[mpeg1 ? 1 : 2][bri] * 1000 / sr) + ((b[p + 2] >> 1) & 1);
  }
  if (offsets.length < 10) return null;
  offsets.push(b.length);

  // a Xing/Info first frame holds no audio but may carry the LAME tag with the encoder delay
  let first = 0, encoderDelay = 576;
  const head = String.fromCharCode(...b.subarray(offsets[0], Math.min(offsets[1], offsets[0] + 200)));
  const x = Math.max(head.indexOf("Xing"), head.indexOf("Info"));
  if (x >= 0) {
    first = 1;
    const at = offsets[0] + x, flags = b[at + 7];
    const lame = at + 8 + (flags & 1 ? 4 : 0) + (flags & 2 ? 4 : 0) + (flags & 4 ? 100 : 0) + (flags & 8 ? 4 : 0);
    if (/^(LAME|Lavc|Lavf)/.test(String.fromCharCode(...b.subarray(lame, lame + 4)))) {
      encoderDelay = (b[lame + 21] << 4) | (b[lame + 22] >> 4);
    }
  }
  return { offsets, rate, samplesPerFrame, channels, first, delay: encoderDelay + MP3_DECODER_DELAY };
}

async function mp3Source(file) {
  const index = mp3Index(new Uint8Array(await file.arrayBuffer()));
  if (!index) return null;
  const { offsets, rate, samplesPerFrame: spf, channels, first, delay } = index;
  const frames = offsets.length - 1 - first;
  return {
    kind: "MP3", sampleRate: rate, duration: Math.max(0, frames * spf - delay) / rate, channels,
    async read(from, to) {
      const out = new Float32Array(to - from);
      const q0 = Math.max(first, first + Math.floor((from + delay) / spf) - MP3_PRE_ROLL);
      const q1 = Math.min(offsets.length - 1, first + Math.ceil((to + delay) / spf) + 1);
      if (q1 <= q0) return out;
      const mono = await decodeMono(await file.slice(offsets[q0], offsets[q1]).arrayBuffer(), rate);
      const s0 = (q0 - first) * spf - delay;   // the recording's sample at decoded index 0
      for (let j = Math.max(0, from - s0, -s0), k = s0 + j - from; j < mono.length && k < out.length; j++, k++) {
        out[k] = mono[j];
      }
      return out;
    }
  };
}
