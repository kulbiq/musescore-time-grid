// Unit tests for the picture page's modules (web/src), in node, no browser:
//   node --test tests/*.test.js tests/*.test.mjs
// Decoding MP3 and other formats needs a browser: tests/web_e2e.mjs covers that and the clipboard.
import test from "node:test";
import assert from "node:assert/strict";
import { web, extension } from "./lib/modules.mjs";
import { RATE, clickWav, sampleAt, clickColumns, peaks, CLICK_RANGES, CLICK_PICTURE, CLICK_ROW } from "./lib/audio.mjs";

const page = web();

test("times read as the Time Grid window writes them, and as people type them", () => {
  assert.equal(page.parseTime("1:02.500"), 62.5);
  assert.equal(page.parseTime("62,5"), 62.5);
  assert.equal(page.parseTime("1:01:02.5"), 3662.5);
  for (const bad of ["", ".", "1:", "1:x", "-3", "1.2.3"]) assert.ok(Number.isNaN(page.parseTime(bad)), bad);
  assert.equal(page.clock(59.9996), "1:00.000");
  assert.equal(page.clock(62.5), "1:02.500");
});

test("the lines from Copy times come through, and Paste picture reads the labels back", () => {
  const plugin = extension();
  const text = plugin.linesText([
    { firstBar: 1, lastBar: 4, start: 0, end: 8, x0Mm: 18.2, x1Mm: 171.44 },
    { firstBar: 5, lastBar: 5, start: 8, end: 10.5, x0Mm: 20, x1Mm: 90 },
  ]);
  const lines = Array.from(page.parseLines(text), l => ({ ...l }));
  assert.deepEqual(lines, [
    { bars: "1-4", start: 0, end: 8, from: 18.2, to: 171.44 },
    { bars: "5", start: 8, end: 10.5, from: 20, to: 90 },
  ]);
  assert.deepEqual({ ...plugin.parsePictureLabel(page.pictureLabel(lines[0])) }, { firstBar: 1, lastBar: 4 });
  assert.deepEqual({ ...plugin.parsePictureLabel(page.pictureLabel(lines[1])) }, { firstBar: 5, lastBar: 5 });
  assert.equal(page.parseLines("bars 1-4 from 0 to 8").length, 0);
});

test("picture size comes from To - From and the height in mm at the dpi", () => {
  const form = { start: "0:01.000", end: "0:03.000", offset: "0:00.500", from: "20", to: "120", height: "15", dpi: "300",
                 kind: "spectrogram", palette: "ink", scale: "log", fmin: "50", fmax: "8000", top: "-10", range: "70", fft: "2048", gain: "0" };
  const [o, problem] = page.pictureOptions(form);
  assert.equal(problem, null);
  assert.deepEqual([o.W, o.H, o.t0, o.t1], [1181, 177, 1.5, 3.5]);
  const problemWith = change => page.pictureOptions({ ...form, ...change })[1];
  assert.match(problemWith({ end: "0:01" }), /End must come after Start/);
  assert.match(problemWith({ to: "10" }), /To must be greater than From/);
  assert.match(problemWith({ start: "soon" }), /Start is not a time/);
  assert.match(problemWith({ dpi: "1200", to: "2000" }), /too big for a browser/);
  assert.match(problemWith({ fmin: "9000" }), /frequencies/);
});

test("the FFT finds a full-scale sine in its bin at 0 dB", () => {
  const n = 1024, bin = 64, x = Float32Array.from({ length: n }, (_, i) => Math.sin(2 * Math.PI * bin * i / n));
  const mag = new Float32Array(n / 2);
  page.spectrum(x, 0, n, new Float32Array(n), new Float32Array(n), mag);
  assert.equal(mag.indexOf(Math.max(...mag)), bin);
  assert.ok(Math.abs(mag[bin] / (n / 4) - 1) < 1e-3);
});

test("a WAV is read piece by piece, mixed to mono, silent outside the recording", async () => {
  for (const format of [{ channels: 2, bits: 16 }, { channels: 1, bits: 24 }]) {
    const src = await page.wavSource(new File([clickWav(format)], "clicks.wav"));
    assert.equal(src.kind, "WAV");
    assert.equal(src.duration, 10);
    const from = RATE - 5, got = Array.from(await src.read(from, from + 10));
    got.forEach((v, i) => assert.ok(Math.abs(v - sampleAt(from + i)) < 1e-4, `${format.bits}-bit sample ${from + i}`));
    assert.deepEqual(Array.from(await src.read(-3, 0)), [0, 0, 0]);
    assert.deepEqual(Array.from(await src.read(RATE * 10, RATE * 10 + 2)), [0, 0]);
  }
});

test("a WAV whose header claims more data than the file holds is read to the file's end", async () => {
  const wav = clickWav({ channels: 1 });
  wav.writeUInt32LE(0xFFFFFFFF, 40);   // a recorder that never finished its header
  assert.equal((await page.wavSource(new File([wav], "x.wav"))).duration, 10);
  assert.equal(await page.wavSource(new File(["not a wav file at all"], "x.wav")), null);
});

// An MP3 of silent MPEG-1 Layer III frames, 128 kbit/s, 44.1 kHz: only the headers matter here.
function mp3({ id3 = false, info = true, encoderDelay = 576, frames = 20 } = {}) {
  const LENGTH = 417, frame = () => { const f = new Uint8Array(LENGTH); f.set([0xFF, 0xFB, 0x90, 0x00]); return f; };
  const parts = [];
  if (id3) parts.push(Uint8Array.from([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 20]), new Uint8Array(20).fill(0xFF));
  if (info) {
    const f = frame(), at = 4 + 32;   // after the header and MPEG-1 stereo side info
    f.set([..."Info"].map(c => c.charCodeAt(0)), at);
    f[at + 7] = 0x0F;                 // frames, bytes, TOC and quality follow: the LAME tag sits 120 bytes on
    const lame = at + 120;
    f.set([..."LAME3.100"].map(c => c.charCodeAt(0)), lame);
    f[lame + 21] = encoderDelay >> 4;
    f[lame + 22] = (encoderDelay & 15) << 4;
    parts.push(f);
  }
  for (let i = 0; i < frames; i++) parts.push(frame());
  return Uint8Array.from(parts.flatMap(p => Array.from(p)));
}

test("MP3 frames are indexed, and the audio's delay read from the LAME tag", () => {
  const index = page.mp3Index(mp3({ id3: true, encoderDelay: 1000 }));
  assert.deepEqual([index.rate, index.samplesPerFrame, index.channels, index.first, index.delay], [44100, 1152, 2, 1, 1000 + 529]);
  assert.equal(index.offsets.length, 21 + 1);              // the Info frame, 20 frames, and the end
  assert.equal(index.offsets[0], 30);                      // just past the ID3 tag
  assert.ok(index.offsets.slice(1).every((o, i) => o - index.offsets[i] === 417));
  const plain = page.mp3Index(mp3({ info: false }));       // no Xing/Info frame: LAME's usual delay
  assert.deepEqual([plain.first, plain.delay, plain.offsets[0]], [0, 576 + 529, 0]);
  assert.equal(page.mp3Index(mp3({ frames: 5, info: false })), null);   // too short to be an MP3
});

// A canvas context in node: drawing only needs createImageData and putImageData.
function fakeContext() {
  let image;
  return {
    createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    putImageData(img) { image = img; },
    alpha: (x, y) => image.data[(y * image.width + x) * 4 + 3],
  };
}

test("a click lands in the pixel column its time maps to, in waveform and spectrogram", async () => {
  const src = await page.wavSource(new File([clickWav()], "clicks.wav"));
  for (const [t0, t1, W] of CLICK_RANGES) {
    for (const kind of ["waveform", "spectrogram"]) {
      const ctx = fakeContext();
      await page.draw(ctx, src, { ...CLICK_PICTURE, W, t0, t1, kind });
      assert.deepEqual(peaks(W, i => ctx.alpha(i, CLICK_ROW[kind])), clickColumns(t0, t1, W), `${kind} ${t0}-${t1}`);
    }
  }
});
