"use strict";
// One picture: pixel column 0 starts at Start, the last column ends at End, nothing around it.
// Time Grid stretches the picture from the first note (From) to the end of the bars (To) and keeps
// its aspect ratio, so Width = To - From and Height in mm at the chosen dpi give its pixel size.
//
// Levels are absolute (dB full scale, waveform gain), not normalised to each picture, so pictures
// of neighbouring lines look alike.

const MAX_SIDE = 16384, MAX_PIXELS = 1 << 26;   // browsers refuse bigger canvases
const MAGMA = [[0, 0, 4], [40, 11, 84], [101, 21, 110], [159, 42, 99], [212, 72, 66], [245, 125, 21], [250, 193, 39], [252, 255, 164]];

// The form's values, as typed -> [options, problem]: problem is null when they make a picture.
function pictureOptions(v) {
  const num = key => Number(v[key]);
  const start = parseTime(v.start), end = parseTime(v.end), offset = parseTime(v.offset);
  const mm = num("to") - num("from"), dpi = num("dpi");
  const o = {
    start, end, t0: start + offset, t1: end + offset,
    W: Math.round(mm / 25.4 * dpi), H: Math.round(num("height") / 25.4 * dpi),
    kind: v.kind, palette: v.palette, scale: v.scale,
    fmin: num("fmin"), fmax: num("fmax"), top: num("top"), range: num("range"), fft: num("fft"), gain: num("gain")
  };
  if (isNaN(start)) return [o, "Start is not a time: write it as m:ss.sss, like the Time Grid window, or in seconds."];
  if (isNaN(end)) return [o, "End is not a time: write it as m:ss.sss, like the Time Grid window, or in seconds."];
  if (isNaN(offset)) return [o, "Score 0:00 is not a time."];
  if (end <= start) return [o, "End must come after Start."];
  if (!(mm > 0)) return [o, "To must be greater than From: copy both from the Time Grid window."];
  if (!(o.H >= 1) || !(dpi > 0)) return [o, "Height and resolution must be positive."];
  if (o.W > MAX_SIDE || o.H > MAX_SIDE || o.W * o.H > MAX_PIXELS) {
    return [o, `${o.W} × ${o.H} pixels is too big for a browser: lower the resolution.`];
  }
  if (o.kind === "spectrogram" && !(o.fmin > 0 && o.fmax > o.fmin && o.range > 0)) {
    return [o, "Check the frequencies and the dB range."];
  }
  return [o, null];
}

// Writes the colour for level v (0..1, 1 = loudest) into rgba at p.
function colour(palette, v, rgba, p) {
  if (palette === "ink") { rgba[p] = rgba[p + 1] = rgba[p + 2] = 0; rgba[p + 3] = v * 255; return; }
  if (palette === "paper") { rgba[p] = rgba[p + 1] = rgba[p + 2] = 255 * (1 - v); rgba[p + 3] = 255; return; }
  const x = v * (MAGMA.length - 1), i = Math.min(Math.floor(x), MAGMA.length - 2), f = x - i;
  for (let c = 0; c < 3; c++) rgba[p + c] = MAGMA[i][c] + f * (MAGMA[i + 1][c] - MAGMA[i][c]);
  rgba[p + 3] = 255;
}

// Draws the picture of options o (see pictureOptions) from source src into ctx, o.W x o.H pixels.
async function draw(ctx, src, o) {
  const img = ctx.createImageData(o.W, o.H);
  const s0 = o.t0 * src.sampleRate, s1 = o.t1 * src.sampleRate;   // fractional sample positions
  await (o.kind === "waveform" ? drawWaveform : drawSpectrogram)(img.data, src, s0, s1, o);
  ctx.putImageData(img, 0, 0);
}

// Each column: a line from the lowest to the highest sample in its time span.
async function drawWaveform(px, src, s0, s1, o) {
  const { W, H } = o, per = (s1 - s0) / W, gain = 10 ** (o.gain / 20);
  const base = Math.floor(s0), x = await src.read(base, Math.ceil(s1) + 1);
  const line = [0, 0, 0, 0];
  colour(o.palette, 1, line, 0);
  if (o.palette === "heat") line.splice(0, 3, ...MAGMA[5]);
  if (o.palette !== "ink") for (let p = 0; p < px.length; p += 4) colour(o.palette, 0, px, p);
  for (let i = 0; i < W; i++) {
    const a = Math.floor(s0 + i * per) - base, b = Math.max(Math.floor(s0 + (i + 1) * per) - base, a + 1);
    let lo = Infinity, hi = -Infinity;
    for (let j = a; j < b; j++) { lo = Math.min(lo, x[j]); hi = Math.max(hi, x[j]); }
    const yTop = Math.max(0, Math.floor(H / 2 * (1 - hi * gain))), yBot = Math.min(H - 1, Math.ceil(H / 2 * (1 - lo * gain)));
    for (let y = yTop; y <= yBot; y++) px.set(line, (y * W + i) * 4);
  }
}

// Each column: the spectrum of a window centred on the middle of its time span, real audio on both
// sides at the edges. Each row covers the FFT bins between its frequencies, top row highest.
async function drawSpectrogram(px, src, s0, s1, o) {
  const { W, H } = o, per = (s1 - s0) / W, rate = src.sampleRate, n = o.fft;
  const base = Math.floor(s0) - n / 2, x = await src.read(base, Math.ceil(s1) + n / 2 + 1);
  const re = new Float32Array(n), im = new Float32Array(n), mag = new Float32Array(n / 2);
  const fmax = Math.min(o.fmax, rate / 2), fmin = Math.min(o.fmin, fmax / 2);
  const freq = y => o.scale === "log" ? fmax * (fmin / fmax) ** (y / H) : fmax - (fmax - fmin) * y / H;
  const rows = [];
  for (let y = 0; y < H; y++) rows.push([freq(y + 1) * n / rate, freq(y) * n / rate]);
  const ref = n / 4;   // a full-scale sine peaks at n/4 through a Hann window: 0 dB
  for (let i = 0; i < W; i++) {
    spectrum(x, Math.round(s0 + (i + 0.5) * per) - n / 2 - base, n, re, im, mag);
    for (let y = 0; y < H; y++) {
      const [lo, hi] = rows[y];
      let m = 0;
      if (hi - lo < 1) {   // a row narrower than a bin interpolates
        const c = (lo + hi) / 2, k = Math.min(Math.floor(c), n / 2 - 2), f = c - k;
        m = mag[k] + f * (mag[k + 1] - mag[k]);
      } else {
        for (let k = Math.floor(lo); k < Math.min(Math.ceil(hi), n / 2); k++) m = Math.max(m, mag[k]);
      }
      const db = 20 * Math.log10(m / ref + 1e-12);
      colour(o.palette, Math.min(1, Math.max(0, (db - (o.top - o.range)) / o.range)), px, (y * W + i) * 4);
    }
  }
}
