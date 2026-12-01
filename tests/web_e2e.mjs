// The picture page in headless Chrome, for what node cannot do: decoding MP3 and FLAC in the browser,
// and the clipboard. Needs Google Chrome and ffmpeg (with libmp3lame). Run:
//   node --test tests/web_e2e.mjs
// The clicks check runs on web/index.html as developed, the round trip on pictures.html as the
// extension carries it (tools/build_page.py).
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { clickWav, clickColumns, encode, ENCODINGS, CLICK_RANGES, CLICK_PICTURE, CLICK_ROW } from "./lib/audio.mjs";
import { launchChrome } from "./lib/chrome.mjs";
import { serve } from "./lib/server.mjs";
import { extension } from "./lib/modules.mjs";

const repo = fileURLToPath(new URL("..", import.meta.url));
const recordings = mkdtempSync(join(tmpdir(), "time-grid-web-"));
const built = mkdtempSync(join(tmpdir(), "time-grid-page-"));
writeFileSync(join(recordings, "clicks.wav"), clickWav());
for (const [name, args] of Object.entries(ENCODINGS)) encode(join(recordings, "clicks.wav"), join(recordings, name), args);
execFileSync("python3", [join(repo, "tools/build_page.py"), join(repo, "web/index.html"), join(built, "index.html")]);

const chrome = await launchChrome();
const dev = await serve(join(repo, "web"), recordings);
const shipped = await serve(built, recordings);
test.after(() => { chrome.close(); dev.close(); shipped.close(); });

test("every format puts each click in the pixel column its time maps to", async () => {
  const tab = await chrome.open(dev.url);
  const names = ["clicks.wav", ...Object.keys(ENCODINGS)];
  const found = await tab.evaluate(`(async () => {
    const level = (ctx, W, row) => { const px = ctx.getImageData(0, 0, W, ${CLICK_PICTURE.H}).data; return i => px[(row * W + i) * 4 + 3]; };
    const out = {};
    for (const name of ${JSON.stringify(names)}) {
      const src = await openSource(new File([await (await fetch(name)).blob()], name));
      for (const [t0, t1, W] of ${JSON.stringify(CLICK_RANGES)}) for (const kind of ["waveform", "spectrogram"]) {
        const ctx = Object.assign(document.createElement("canvas"), { width: W, height: ${CLICK_PICTURE.H} }).getContext("2d");
        await draw(ctx, src, { ...${JSON.stringify(CLICK_PICTURE)}, W, t0, t1, kind });
        const at = level(ctx, W, ${JSON.stringify(CLICK_ROW)}[kind]), peaks = [];
        for (let i = 1; i < W - 1; i++) if (at(i) > 100 && at(i) >= at(i - 1) && at(i) > at(i + 1)) peaks.push(i);
        out[name + " " + kind + " " + t0 + "-" + t1] = peaks;
      }
    }
    return out;
  })()`);
  for (const [key, peaks] of Object.entries(found)) {
    const [t0, t1] = key.split(" ").pop().split("-").map(Number), W = CLICK_RANGES.find(r => r[0] === t0)[2];
    assert.deepEqual(peaks, clickColumns(t0, t1, W), key);
  }
  assert.equal(Object.keys(found).length, names.length * CLICK_RANGES.length * 2);
});

test("lines from Copy times give one labelled picture per line, the next copied on coming back", async () => {
  const plugin = extension();
  const linesText = plugin.linesText([
    { firstBar: 1, lastBar: 4, start: 0, end: 2.5, x0Mm: 20, x1Mm: 120 },
    { firstBar: 5, lastBar: 8, start: 2.5, end: 5, x0Mm: 15.5, x1Mm: 185.25 },
  ]);
  await chrome.allowClipboard(shipped.url.slice(0, -1));
  const tab = await chrome.open(shipped.url);
  const fields = `["start", "end", "from", "to"].map(id => document.getElementById(id).value).join(" ")`;
  const clipboard = `(async () => {
    const [item] = await navigator.clipboard.read();
    const bitmap = await createImageBitmap(await item.getType("image/png"));
    return { label: await (await item.getType("text/plain")).text(), size: bitmap.width + "x" + bitmap.height };
  })()`;
  const status = `document.getElementById("status").textContent`;

  await tab.evaluate(`(async () => {
    const lines = document.getElementById("lines");
    lines.value = ${JSON.stringify(linesText)};
    lines.dispatchEvent(new Event("input"));
    const input = document.getElementById("file"), files = new DataTransfer();
    files.items.add(new File([await (await fetch("cbr.mp3")).blob()], "cbr.mp3"));
    input.files = files.files;
    input.dispatchEvent(new Event("change"));
  })()`);
  await tab.until("page.drawn");
  assert.equal(await tab.evaluate(fields), "0:00.000 0:02.500 20.00 120.00");
  assert.equal(await tab.evaluate(`[...document.querySelectorAll("#lineList button")]
    .map(b => b.textContent + (b.ariaPressed === "true" ? "*" : "")).join(", ")`), "Bars 1-4*, Bars 5-8");

  await tab.evaluate(`document.getElementById("copy").click()`);
  await tab.until("page.copyNextOnReturn");
  const px = mm => Math.round(mm / 25.4 * 300), height = px(15);   // the page's default 15 mm at 300 dpi
  const first = await tab.evaluate(clipboard);
  assert.deepEqual(first, { label: "Time Grid picture: bars 1-4", size: `${px(100)}x${height}` });
  assert.deepEqual({ ...plugin.parsePictureLabel(first.label) }, { firstBar: 1, lastBar: 4 });
  assert.match(await tab.evaluate(status), /Then come back here for bars 5-8/);

  await tab.evaluate(`window.dispatchEvent(new Event("focus"))`);
  await tab.until(`page.current === 1 && /Bars 5-8 are on/.test(${status})`);
  assert.equal(await tab.evaluate(fields), "0:02.500 0:05.000 15.50 185.25");
  assert.deepEqual(await tab.evaluate(clipboard), { label: "Time Grid picture: bars 5-8", size: `${px(169.75)}x${height}` });
  assert.match(await tab.evaluate(status), /That is the last line/);
  assert.equal(await tab.evaluate("page.copyNextOnReturn"), false);
});
