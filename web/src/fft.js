"use strict";
// A radix-2 FFT, in place, with its tables kept per size.

const fftCache = new Map();

function fftTables(n) {
  if (!fftCache.has(n)) {
    const rev = new Uint32Array(n), cos = new Float32Array(n / 2), sin = new Float32Array(n / 2), hann = new Float32Array(n);
    for (let i = 0, bits = Math.log2(n); i < n; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
      rev[i] = r;
      hann[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / n);
    }
    for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / n); sin[i] = -Math.sin(2 * Math.PI * i / n); }
    fftCache.set(n, { rev, cos, sin, hann });
  }
  return fftCache.get(n);
}

// Magnitudes |X[k]|, k < n/2, of the Hann-windowed frame x[at .. at+n), into mag.
// re and im are scratch arrays of length n.
function spectrum(x, at, n, re, im, mag) {
  const { rev, cos, sin, hann } = fftTables(n);
  for (let i = 0; i < n; i++) { re[rev[i]] = x[at + i] * hann[i]; im[rev[i]] = 0; }
  for (let size = 2; size <= n; size *= 2) {
    const half = size / 2, step = n / size;
    for (let s = 0; s < n; s += size) {
      for (let j = 0, k = 0; j < half; j++, k += step) {
        const a = s + j, b = a + half;
        const tr = re[b] * cos[k] - im[b] * sin[k], ti = re[b] * sin[k] + im[b] * cos[k];
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
      }
    }
  }
  for (let k = 0; k < n / 2; k++) mag[k] = Math.hypot(re[k], im[k]);
}
