// The texts the dialog and the picture page pass through the clipboard (time_grid/src/clipboard.js).
// Run with: node --test tests/*.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const core = vm.createContext({});
for (const file of ["report.js", "clipboard.js"]) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, "../time_grid/src", file), "utf8"), core);
}

test("lines are a header and one tab-separated row per line", () => {
    const text = core.linesText([
        { firstBar: 1, lastBar: 4, start: 0, end: 8.0004, x0Mm: 18.2, x1Mm: 171.444 },
        { firstBar: 5, lastBar: 5, start: 8, end: 10.5, x0Mm: 20, x1Mm: 90 },
    ]);
    assert.strictEqual(text, "Time Grid lines\tbars\tstart (s)\tend (s)\tfrom (mm)\tto (mm)\n"
        + "1-4\t0.000\t8.000\t18.20\t171.44\n5\t8.000\t10.500\t20.00\t90.00");
});

test("a picture label names its bars", () => {
    assert.deepStrictEqual({ ...core.parsePictureLabel("Time Grid picture: bars 5-8") }, { firstBar: 5, lastBar: 8 });
    assert.deepStrictEqual({ ...core.parsePictureLabel(" Time Grid picture: bars 12\n") }, { firstBar: 12, lastBar: 12 });
});

test("anything else on the clipboard is no label, so nothing gets pasted", () => {
    for (const text of ["", null, undefined, "bars 5-8", "Time Grid picture: bars 8-5", "Time Grid picture: bars 0",
                        "Time Grid picture: bars 5-8 and more", "<museScore>...</museScore>"]) {
        assert.strictEqual(core.parsePictureLabel(text), null, String(text));
    }
});
