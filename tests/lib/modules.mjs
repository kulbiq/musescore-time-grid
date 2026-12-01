// The plain scripts of the extension and the picture page, loaded into node the way MuseScore and the
// browser load them: one shared global scope per set, no modules. Values made inside come from another
// realm, so compare them as plain data: { ...object } or Array.from(array).
import { readFileSync } from "node:fs";
import vm from "node:vm";

function load(folder, files, globals = {}) {
  const context = vm.createContext({ ...globals });
  for (const f of files) {
    const url = new URL(`../../${folder}/${f}`, import.meta.url);
    vm.runInContext(readFileSync(url, "utf8"), context, { filename: url.pathname });
  }
  return context;
}

// The picture page without page.js, which needs a document. File and Blob are Node's.
export const web = () => load("web/src", ["time.js", "fft.js", "wav.js", "mp3.js", "audio.js", "picture.js", "lines.js"],
                              { File, Blob });

// What the extension's clipboard texts need.
export const extension = () => load("time_grid/src", ["report.js", "clipboard.js"]);
