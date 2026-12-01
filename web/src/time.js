"use strict";
// Times as the Time Grid window shows them (m:ss.sss) and as people type them.

// "1:02.5", "62.5", "1:01:02,5" (comma decimals too) -> seconds, NaN when unreadable
function parseTime(text) {
  const parts = String(text).trim().replace(",", ".").split(":");
  if (!parts[0] && parts.length === 1) return NaN;
  let s = 0;
  for (const p of parts) {
    if (!/^\d*\.?\d*$/.test(p) || p === "" || p === ".") return NaN;
    s = s * 60 + Number(p);
  }
  return s;
}

// seconds -> "m:ss.sss", like Main.qml's clock()
function clock(sec) {
  sec = Math.round(sec * 1000) / 1000;   // so 59.9996 s shows as 1:00.000, not 0:60.000
  const m = Math.floor(sec / 60), s = (sec - m * 60).toFixed(3);
  return m + ":" + (s < 10 ? "0" : "") + s;
}
