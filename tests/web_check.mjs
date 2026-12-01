// End-to-end check of web/index.html in headless Chrome: clicks at known times in WAV and MP3 files
// must land in the pixel column their time maps to, in both waveform and spectrogram.
// Needs Google Chrome and ffmpeg (with libmp3lame). Run: node tests/web_check.mjs
import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import vm from "node:vm";

const CHROME = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const dir = mkdtempSync(join(tmpdir(), "time-grid-web-"));

// 10 s of a quiet 440 Hz tone with 20-sample clicks at 1, 2 and 3.5 s, 16-bit stereo 44.1 kHz
const RATE = 44100, CLICKS = [1, 2, 3.5], N = RATE * 10;
const wav = Buffer.alloc(44 + N * 4);
wav.write("RIFF", 0); wav.writeUInt32LE(36 + N * 4, 4); wav.write("WAVEfmt ", 8);
wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(2, 22); wav.writeUInt32LE(RATE, 24);
wav.writeUInt32LE(RATE * 4, 28); wav.writeUInt16LE(4, 32); wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(N * 4, 40);
for (let i = 0; i < N; i++) {
  const click = CLICKS.some(c => i >= c * RATE && i < c * RATE + 20);
  const v = Math.round((click ? 0.9 : 0.1 * Math.sin(2 * Math.PI * 440 * i / RATE)) * 32767);
  wav.writeInt16LE(v, 44 + i * 4); wav.writeInt16LE(v, 46 + i * 4);
}
writeFileSync(join(dir, "clicks.wav"), wav);
const ff = (...a) => execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-i", join(dir, "clicks.wav"), ...a]);
const FILES = {
  "clicks.wav": null,
  "clicks24.wav": ["-c:a", "pcm_s24le"],
  "cbr.mp3": ["-c:a", "libmp3lame", "-b:a", "192k"],
  "vbr48.mp3": ["-ar", "48000", "-c:a", "libmp3lame", "-q:a", "2"],
  "noxing.mp3": ["-c:a", "libmp3lame", "-b:a", "192k", "-write_xing", "0"],
  "id3.mp3": ["-metadata", "title=T", "-c:a", "libmp3lame", "-b:a", "192k"],
  "clicks.flac": ["-c:a", "flac"],
};
for (const [name, args] of Object.entries(FILES)) if (args) ff(...args, join(dir, name));

const page = new URL("../web/index.html", import.meta.url);
const server = createServer((req, res) => {
  const name = decodeURIComponent(req.url.slice(1));
  try { res.end(readFileSync(name === "" ? page : join(dir, name))); } catch { res.statusCode = 404; res.end(); }
}).listen(0, "127.0.0.1");
await new Promise(r => server.on("listening", r));
const url = `http://127.0.0.1:${server.address().port}/`;

const chrome = spawn(CHROME, ["--headless=new", "--remote-debugging-port=0", "--user-data-dir=" + mkdtempSync(join(tmpdir(), "chrome-")), "about:blank"]);
const wsUrl = await new Promise((resolve, reject) => {
  let err = "";
  chrome.stderr.on("data", d => { err += d; const m = err.match(/ws:\/\/\S+/); if (m) resolve(m[0]); });
  chrome.on("exit", () => reject(new Error("Chrome exited: " + err)));
});
const browser = new WebSocket(wsUrl);
await new Promise(r => browser.onopen = r);
let id = 0;
const pending = new Map();
browser.onmessage = m => { const d = JSON.parse(m.data); pending.get(d.id)?.(d); };
const send = (method, params = {}, sessionId) => new Promise(r => { pending.set(++id, r); browser.send(JSON.stringify({ id, method, params, sessionId })); });

try {
  const { result: { targetId } } = await send("Target.createTarget", { url });
  const { result: { sessionId } } = await send("Target.attachToTarget", { targetId, flatten: true });
  let found;
  for (let i = 0; i < 50 && !found; i++) {
    await new Promise(r => setTimeout(r, 100));
    found = (await send("Runtime.evaluate", { expression: "typeof draw === 'function'", returnByValue: true }, sessionId)).result.result.value;
  }
  // [t0, t1, width]: 5 ms per pixel, so the clicks land on columns (click - t0) / 0.005
  const RANGES = [[0, 5, 1000], [1.9, 3.6, 340]];
  const expression = `(async () => {
    const out = {};
    for (const name of ${JSON.stringify(Object.keys(FILES))}) {
      const src = await openSource(new File([await (await fetch(name)).blob()], name));
      for (const [t0, t1, W] of ${JSON.stringify(RANGES)}) for (const kind of ["waveform", "spectrogram"]) {
        const ctx = Object.assign(document.createElement("canvas"), { width: W, height: 200 }).getContext("2d");
        await draw(ctx, src, { W, H: 200, t0, t1, kind, palette: "ink", scale: "linear",
                               fmin: 4000, fmax: 10000, top: -10, range: 70, fft: 1024, gain: 0 });
        const px = ctx.getImageData(0, 0, W, 200).data, level = i => px[((kind === "waveform" ? 30 : 100) * W + i) * 4 + 3];
        const peaks = [];
        for (let i = 1; i < W - 1; i++) if (level(i) > 100 && level(i) >= level(i - 1) && level(i) > level(i + 1)) peaks.push(i);
        out[name + " " + kind + " " + t0 + "-" + t1] = peaks;
      }
    }
    return out;
  })()`;
  const { result } = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
  assert.ok(result.result.value, JSON.stringify(result));
  const failures = [];
  for (const [key, peaks] of Object.entries(result.result.value)) {
    const [t0, t1] = key.split(" ").pop().split("-").map(Number);
    const want = CLICKS.filter(c => c > t0 && c < t1).map(c => Math.round((c - t0) / 0.005));
    if (JSON.stringify(peaks) !== JSON.stringify(want)) failures.push(`${key}: clicks at columns ${peaks}, expected ${want}`);
  }
  assert.deepEqual(failures, []);
  console.log(`ok: clicks in the right pixel column for ${Object.keys(FILES).length} files, waveform and spectrogram`);

  // The round trip with the plugin: the lines its Copy times makes (its own code, run here), pasted
  // into the page, give one picture per line; Copy picture puts it on the clipboard with the label
  // Paste picture reads, and coming back to the page copies the next line.
  const core = vm.createContext({});
  for (const f of ["report.js", "clipboard.js"]) vm.runInContext(readFileSync(new URL("../time_grid/src/" + f, import.meta.url), "utf8"), core);
  const linesText = core.linesText([
    { firstBar: 1, lastBar: 4, start: 0, end: 2.5, x0Mm: 20, x1Mm: 120 },
    { firstBar: 5, lastBar: 8, start: 2.5, end: 5, x0Mm: 15.5, x1Mm: 185.25 },
  ]);
  await send("Browser.grantPermissions", { origin: url.slice(0, -1), permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"] });
  await send("Emulation.setFocusEmulationEnabled", { enabled: true }, sessionId);
  const flow = `(async () => {
    const wait = async test => { for (let i = 0; i < 100 && !test(); i++) await new Promise(r => setTimeout(r, 50)); return test(); };
    const clipboard = async () => {
      const [item] = await navigator.clipboard.read();
      const bitmap = await createImageBitmap(await item.getType("image/png"));
      return { label: await (await item.getType("text/plain")).text(), size: bitmap.width + "x" + bitmap.height };
    };
    const lines = document.getElementById("lines");
    lines.value = ${JSON.stringify(linesText)};
    lines.dispatchEvent(new Event("input"));
    const input = document.getElementById("file"), dt = new DataTransfer();
    dt.items.add(new File([await (await fetch("cbr.mp3")).blob()], "cbr.mp3"));
    input.files = dt.files;
    input.dispatchEvent(new Event("change"));
    await wait(() => drawn);
    const first = { fields: ["start", "end", "from", "to"].map(id => document.getElementById(id).value).join(" "),
                    buttons: [...document.querySelectorAll("#lineList button")].map(b => b.textContent + (b.ariaPressed === "true" ? "*" : "")).join(", ") };
    document.getElementById("copy").click();
    await wait(() => copyNextOnReturn);
    first.clipboard = await clipboard();
    first.status = document.getElementById("status").textContent;
    window.dispatchEvent(new Event("focus"));
    await wait(() => current === 1 && /Bars 5-8 are on/.test(document.getElementById("status").textContent));
    const second = { fields: ["start", "end", "from", "to"].map(id => document.getElementById(id).value).join(" "),
                     clipboard: await clipboard(), status: document.getElementById("status").textContent, again: copyNextOnReturn };
    return { first, second };
  })()`;
  const got = (await send("Runtime.evaluate", { expression: flow, awaitPromise: true, returnByValue: true }, sessionId)).result;
  assert.ok(got.result?.value, JSON.stringify(got));
  const { first, second } = got.result.value;
  const px = mm => Math.round(mm / 25.4 * 300), height = px(15);   // the page's default 15 mm at 300 dpi
  assert.equal(first.fields, "0:00.000 0:02.500 20.00 120.00");
  assert.equal(first.buttons, "Bars 1-4*, Bars 5-8");
  assert.deepEqual(first.clipboard, { label: "Time Grid picture: bars 1-4", size: `${px(100)}x${height}` });
  assert.deepEqual({ ...core.parsePictureLabel(first.clipboard.label) }, { firstBar: 1, lastBar: 4 });
  assert.match(first.status, /Then come back here for bars 5-8/);
  assert.equal(second.fields, "0:02.500 0:05.000 15.50 185.25");
  assert.deepEqual(second.clipboard, { label: "Time Grid picture: bars 5-8", size: `${px(169.75)}x${height}` });
  assert.match(second.status, /That is the last line/);
  assert.equal(second.again, false);
  console.log("ok: lines from Copy times give one picture per line, labelled for Paste picture, the next one copied on return");
} finally {
  chrome.kill();
  server.close();
}
