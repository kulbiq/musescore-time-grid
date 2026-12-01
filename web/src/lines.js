"use strict";
// The texts the page and Time Grid pass through the clipboard (time_grid/src/clipboard.js):
// - Copy times in Time Grid gives a header, then per line its bars, start and end in seconds,
//   From and To in mm, tab separated.
// - Each picture goes back with a label naming its bars, which Paste picture reads to know where it goes.

const PICTURE_LABEL = "Time Grid picture: bars ";

// The text from Copy times -> [{ bars: "1-4", start, end, from, to }], nothing for any other text.
function parseLines(text) {
  const lines = [];
  for (const row of String(text).split(/\r?\n/)) {
    const m = /^(\d+(?:-\d+)?)\t(\d+\.?\d*)\t(\d+\.?\d*)\t(-?\d+\.?\d*)\t(-?\d+\.?\d*)$/.exec(row.trim());
    if (m) lines.push({ bars: m[1], start: +m[2], end: +m[3], from: +m[4], to: +m[5] });
  }
  return lines;
}

function pictureLabel(line) {
  return PICTURE_LABEL + line.bars;
}
