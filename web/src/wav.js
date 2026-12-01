"use strict";
// WAV recordings: only the header is read up front, every read() slices just the bytes it needs,
// so a file of any length opens at once. Returns a source as described in audio.js, or null for
// anything that is not uncompressed PCM or float WAV.

async function wavSource(file) {
  const bytes = async (at, n) => new DataView(await file.slice(at, at + n).arrayBuffer());
  const tag = (v, at) => String.fromCharCode(v.getUint8(at), v.getUint8(at + 1), v.getUint8(at + 2), v.getUint8(at + 3));
  const riff = await bytes(0, 12);
  if (riff.byteLength < 12 || tag(riff, 0) !== "RIFF" || tag(riff, 8) !== "WAVE") return null;
  let fmt = null, at = 12;
  while (at + 8 <= file.size) {
    const h = await bytes(at, 8), id = tag(h, 0), size = h.getUint32(4, true);
    if (id === "fmt ") {
      const f = await bytes(at + 8, Math.min(size, 40));
      fmt = { format: f.getUint16(0, true), channels: f.getUint16(2, true), rate: f.getUint32(4, true),
              block: f.getUint16(12, true), bits: f.getUint16(14, true) };
      if (fmt.format === 0xFFFE && size >= 26) fmt.format = f.getUint16(24, true);   // WAVE_FORMAT_EXTENSIBLE
    } else if (id === "data") {
      if (!fmt) return null;
      // a recorder that stopped early leaves a wrong size: trust the file's length instead
      const dataSize = Math.min(size, file.size - at - 8);
      return pcmSource(file, fmt, at + 8, Math.floor(dataSize / fmt.block));
    }
    at += 8 + size + (size & 1);
  }
  return null;
}

function pcmSource(file, fmt, dataStart, frames) {
  const { format, channels, block, bits } = fmt, width = bits / 8;
  const sample =
    format === 1 && bits === 8  ? (v, p) => (v.getUint8(p) - 128) / 128 :
    format === 1 && bits === 16 ? (v, p) => v.getInt16(p, true) / 32768 :
    format === 1 && bits === 24 ? (v, p) => ((v.getInt8(p + 2) << 16) | (v.getUint8(p + 1) << 8) | v.getUint8(p)) / 8388608 :
    format === 1 && bits === 32 ? (v, p) => v.getInt32(p, true) / 2147483648 :
    format === 3 && bits === 32 ? (v, p) => v.getFloat32(p, true) :
    format === 3 && bits === 64 ? (v, p) => v.getFloat64(p, true) : null;
  if (!sample) return null;   // compressed WAV: let the browser decode it
  return {
    kind: "WAV", sampleRate: fmt.rate, duration: frames / fmt.rate, channels,
    async read(from, to) {
      const out = new Float32Array(to - from), a = Math.max(from, 0), b = Math.min(to, frames);
      if (b <= a) return out;
      const v = new DataView(await file.slice(dataStart + a * block, dataStart + b * block).arrayBuffer());
      for (let i = 0; i < b - a; i++) {
        let sum = 0;
        for (let c = 0; c < channels; c++) sum += sample(v, i * block + c * width);
        out[a - from + i] = sum / channels;
      }
      return out;
    }
  };
}
