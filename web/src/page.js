"use strict";
// The page itself: reads the form, draws the picture (picture.js) from the recording (audio.js),
// and passes lines and pictures to and from Time Grid through the clipboard (lines.js).

const $ = id => document.getElementById(id);
const FIELDS = ["start", "end", "offset", "from", "to", "height", "dpi",
                "kind", "palette", "scale", "fmin", "fmax", "top", "range", "fft", "gain"];

const page = {
  source: null, sourceName: "",
  job: 0,                    // the latest drawing: an older one that finishes later is dropped
  drawn: false,              // the canvas shows the form as it is
  downloadUrl: null,
  lines: [], current: -1,    // the lines from Time Grid, and the one in the form
  copyNextOnReturn: false,   // after Copy picture: coming back to the page copies the next line
};

function say(text, error) {
  $("status").textContent = text;
  $("status").className = error ? "error" : "";
}

// ---------- the picture

async function update() {
  for (const el of document.querySelectorAll("[data-for]")) el.classList.toggle("hidden", el.dataset.for !== $("kind").value);
  const [o, problem] = pictureOptions(Object.fromEntries(FIELDS.map(id => [id, $(id).value])));
  $("pixels").textContent = o.W > 0 && o.H > 0 ? `The picture: ${o.W} × ${o.H} pixels.` : "";
  page.drawn = false;
  $("copy").disabled = true;
  if (!page.source) return say(page.lines.length ? "Choose the recording." : "Paste the lines from Time Grid and choose the recording.");
  if (problem) return say(problem, true);
  const job = ++page.job;
  say("Drawing…");
  const canvas = document.createElement("canvas");
  canvas.width = o.W; canvas.height = o.H;
  await new Promise(requestAnimationFrame);
  try {
    await draw(canvas.getContext("2d"), page.source, o);
  } catch (e) {
    return job === page.job && say("Could not draw it: " + e.message, true);
  }
  if (job !== page.job) return;   // the form changed meanwhile, a newer drawing is on its way
  $("out").replaceWith(canvas);
  canvas.id = "out";
  $("preview").classList.remove("hidden");
  $("actions").classList.remove("hidden");
  page.drawn = true;
  $("copy").disabled = false;
  const past = o.t1 > page.source.duration ? ` The recording ends at ${clock(page.source.duration)}: the rest is silent.` : "";
  say(`${o.kind === "waveform" ? "Waveform" : "Spectrogram"} of ${clock(o.t0)} to ${clock(o.t1)} in the recording, ${o.W} × ${o.H} pixels.${past}`);
  canvas.toBlob(blob => job === page.job && offerDownload(blob, o), "image/png");
}

function offerDownload(blob, o) {
  if (page.downloadUrl) URL.revokeObjectURL(page.downloadUrl);
  page.downloadUrl = URL.createObjectURL(blob);
  const a = $("download"), line = page.lines[page.current];
  a.href = page.downloadUrl;
  a.download = (line ? `${page.sourceName} bars ${line.bars} ${o.kind}.png`
                     : `${page.sourceName} ${o.kind} ${clock(o.start)}-${clock(o.end)}.png`).replace(/[:/\\]/g, ".");
}

async function openRecording(file) {
  page.source = null; page.job++;
  $("preview").classList.add("hidden"); $("actions").classList.add("hidden");
  say(`Reading ${file.name}…`);
  try {
    page.source = await openSource(file);
  } catch (e) {
    return say(`Could not read ${file.name}: ${e.message || "this browser cannot decode it"}. Try a WAV.`, true);
  }
  const src = page.source;
  page.sourceName = file.name.replace(/\.[^.]*$/, "");
  $("info").textContent = `${file.name}: ${clock(src.duration)}, ${src.sampleRate} Hz, ` +
    `${src.channels === 1 ? "mono" : src.channels + " channels mixed to mono"}` +
    (src.kind === "decoded" ? ", decoded in memory." : ", read piece by piece.");
  if (!$("end").value) $("end").value = clock(Math.min(src.duration, 10));
  update();
}

// ---------- lines from Time Grid, pictures back to it

function takeLines(text) {
  const found = parseLines(text);
  if (!found.length) return say("No Time Grid lines in what was pasted: press Copy times in Time Grid, then paste again.", true);
  page.lines = found;
  page.copyNextOnReturn = false;
  $("lines").value = "";
  $("lines").placeholder = `${found.length} line${found.length === 1 ? "" : "s"} from Time Grid. Paste again to replace them.`;
  selectLine(0);
}

function showLines() {
  $("lineList").replaceChildren(...page.lines.map((line, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = `Bars ${line.bars}`;
    b.title = `${clock(line.start)} to ${clock(line.end)}`;
    b.setAttribute("aria-pressed", i === page.current);
    b.addEventListener("click", () => { page.copyNextOnReturn = false; selectLine(i); });
    return b;
  }));
}

function selectLine(i) {
  page.current = i;
  const line = page.lines[i];
  $("start").value = clock(line.start); $("end").value = clock(line.end);
  $("from").value = line.from.toFixed(2); $("to").value = line.to.toFixed(2);
  showLines();
  return update();
}

// Puts the drawn picture on the clipboard, labelled with its line's bars. The ClipboardItem is made
// right away, the PNG follows as a promise: Safari only allows that inside the click.
async function copyPicture(auto) {
  const line = page.lines[page.current], canvas = $("out");
  const items = { "image/png": new Promise(resolve => canvas.toBlob(resolve, "image/png")) };
  if (line) items["text/plain"] = new Blob([pictureLabel(line)], { type: "text/plain" });
  try {
    await navigator.clipboard.write([new ClipboardItem(items)]);
  } catch (e) {
    // loud: the clipboard still holds the line before, which Time Grid would refuse to paste twice
    say(auto ? `Bars ${line.bars} are not copied yet: press Copy picture.` : `Could not copy the picture: ${e.message}`, true);
    return;
  }
  const next = page.lines[page.current + 1];
  page.copyNextOnReturn = !!line && !!next;
  say(!line ? "The picture is on the clipboard: in MuseScore, click the note it starts on and paste it (Cmd+V or Ctrl+V), then align it."
    : `Bars ${line.bars} are on the clipboard: press Paste picture in Time Grid.` +
      (next ? ` Then come back here for bars ${next.bars}.` : " That is the last line."));
}

// back from MuseScore after Paste picture: the next line goes on the clipboard by itself
async function copyNextLine() {
  if (!page.copyNextOnReturn) return;
  page.copyNextOnReturn = false;
  await selectLine(page.current + 1);
  if (page.drawn) copyPicture(true);
}

// ---------- events

$("lines").addEventListener("input", () => takeLines($("lines").value));
$("file").addEventListener("change", () => $("file").files[0] && openRecording($("file").files[0]));
$("form").addEventListener("change", e => e.target.id !== "file" && e.target.id !== "lines" && update());
$("copy").addEventListener("click", () => copyPicture(false));
window.addEventListener("focus", copyNextLine);
update();
