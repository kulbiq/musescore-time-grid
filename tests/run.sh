#!/bin/sh
# Runs the node unit tests, then the headless end-to-end check: installs the extension,
# runs it on a generated score through the real MuseScore binary, and renders
# before/after PNGs into tests/out.
set -e
cd "$(dirname "$0")/.."
node --test --test-reporter=dot tests/*.test.js tests/*.test.mjs
M="${MSCORE:-/Applications/MuseScore 4.app/Contents/MacOS/mscore}"
out="$PWD/tests/out"
rm -rf "$out" && mkdir -p "$out"
# The tests install a copy of their own, under a name of its own: with the name of an installed
# Time Grid, MuseScore would run that one instead. It goes again afterwards.
installed="$HOME/Library/Application Support/MuseScore/MuseScore4/extensions/time_grid_test"
X="musescore://extensions/time_grid_test"
trap 'rm -rf "$installed"' EXIT
./install.sh "$installed" >/dev/null
sed -i '' "s#\"musescore://extensions/time_grid\"#\"$X\"#" "$installed/manifest.json"
grep -q "\"$X\"" "$installed/manifest.json" || { echo "FAILED: the test copy keeps the extension's name"; exit 1; }
test -f "$installed/pictures.html" || { echo "FAILED: the picture page is not installed"; exit 1; }
python3 tests/make_score.py "$out/test.musicxml"
"$M" -o "$out/plain.mscz" "$out/test.musicxml" >/dev/null 2>&1
python3 tests/add_image.py "$out/plain.mscz" "$out/before.mscz"
echo "[{\"in\":\"$out/before.mscz\",\"out\":\"$out/after.mscz\"}]" > "$out/job.json"
"$M" -j "$out/job.json" --extension "$X?action=selftest" >/dev/null 2>&1 || true
echo "[{\"in\":\"$out/after.mscz\",\"out\":\"$out/reloaded.mscz\"}]" > "$out/job2.json"
logs="$HOME/Library/Application Support/MuseScore/MuseScore4/logs"
show() { grep -h "time_grid \|core.js" "$logs/$(ls -t "$logs" | head -1)" | sed 's/.*| //'; }
show
test -f "$out/after.mscz" || { echo "FAILED: selftest"; exit 1; }
"$M" -j "$out/job2.json" --extension "$X?action=verify" >/dev/null 2>&1 || true
show
test -f "$out/reloaded.mscz" || { echo "FAILED: spacing did not survive save and reload"; exit 1; }
echo "[{\"in\":\"$PWD/tests/gui.mscz\",\"out\":\"$out/gui-kept.mscz\"}]" > "$out/job3.json"
"$M" -j "$out/job3.json" --extension "$X?action=keepall" >/dev/null 2>&1 || true
show
test -f "$out/gui-kept.mscz" || { echo "FAILED: keep bars on gui.mscz"; exit 1; }
python3 tests/make_edge_score.py "$out/edges.musicxml"
"$M" -o "$out/edges.mscz" "$out/edges.musicxml" >/dev/null 2>&1
echo "[{\"in\":\"$out/edges.mscz\",\"out\":\"$out/edges-after.mscz\"}]" > "$out/job4.json"
"$M" -j "$out/job4.json" --extension "$X?action=edges" >/dev/null 2>&1 || true
show
test -f "$out/edges-after.mscz" || { echo "FAILED: signatures and repeats"; exit 1; }
# Paste picture: a picture and its label on the clipboard, as the picture page leaves them.
# This replaces whatever was on the clipboard.
clip() {   # clip <png file or ""> <text>
    osascript -l JavaScript -e 'function run(a) { ObjC.import("AppKit"); var pb = $.NSPasteboard.generalPasteboard;
        pb.clearContents; if (a[0]) pb.setDataForType($.NSData.dataWithContentsOfFile(a[0]), $.NSPasteboardTypePNG);
        pb.setStringForType(a[1], $.NSPasteboardTypeString); }' "$1" "$2"
}
run() {   # run <action> <in> <out>
    echo "[{\"in\":\"$2\",\"out\":\"$3\"}]" > "$out/job-$1.json"
    "$M" -j "$out/job-$1.json" --extension "$X?action=$1" >/dev/null 2>&1 || true
    show
    test -f "$3" || { echo "FAILED: $1"; exit 1; }
}
python3 -c 'import sys; sys.path.insert(0, "tests"); import add_image; open(sys.argv[1], "wb").write(add_image.png(400, 60))' "$out/picture.png"
clip "$out/picture.png" "Time Grid picture: bars 3-4"
run paste "$out/plain.mscz" "$out/pasted.mscz"
run pastereload "$out/pasted.mscz" "$out/pasted-reloaded.mscz"
clip "" "Time Grid picture: bars 3-4"
run pastenothing "$out/plain.mscz" "$out/pasted-nothing.mscz"
"$M" -r 100 -o "$out/before.png" "$out/before.mscz" >/dev/null 2>&1
"$M" -r 100 -o "$out/after.png" "$out/after.mscz" >/dev/null 2>&1
"$M" -r 100 -o "$out/pasted.png" "$out/pasted.mscz" >/dev/null 2>&1
echo "OK - see $out"
