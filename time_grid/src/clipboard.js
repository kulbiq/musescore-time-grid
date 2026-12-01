// The dialog and the picture page (web/index.html) talk through the clipboard: MuseScore 4.7 gives
// extensions no other way in or out, and no way to load a picture file.
// - Copy times puts the dialog's lines on the clipboard as text (linesText), the page reads them.
// - The page puts one line's picture on the clipboard, labelled with its bars (PICTURE_LABEL).
//   Paste picture reads the label, pastes the picture with MuseScore's own Paste onto the first
//   note or rest of the top staff in the first of those bars, and aligns it over them.
// Both texts stay in English in every UI language: the page and the dialog parse them.

var LINES_HEADER = "Time Grid lines";
var PICTURE_LABEL = "Time Grid picture: bars ";

// The rows of describe() as tab-separated text: a header, then per line its bars, start and end in
// seconds, From and To in mm.
function linesText(rows) {
    return [LINES_HEADER + "\tbars\tstart (s)\tend (s)\tfrom (mm)\tto (mm)"].concat(rows.map(function (r) {
        return [barsLabel(r.firstBar, r.lastBar), r.start.toFixed(3), r.end.toFixed(3),
                r.x0Mm.toFixed(2), r.x1Mm.toFixed(2)].join("\t");
    })).join("\n");
}

// "Time Grid picture: bars 5-8" -> { firstBar: 5, lastBar: 8 }, null for any other text.
function parsePictureLabel(text) {
    var m = /^Time Grid picture: bars (\d+)(?:-(\d+))?$/.exec(String(text || "").trim());
    if (!m) {
        return null;
    }
    var first = Number(m[1]), last = Number(m[2] || m[1]);
    return first >= 1 && last >= first ? { firstBar: first, lastBar: last } : null;
}

// Pastes the picture on the clipboard onto bar firstBar and aligns it to bars firstBar to lastBar,
// cut off where the system ends. Returns { pasted, aligned, firstBar, lastBar, missing, already }:
// missing when the score has no such bar, already when the bar has its picture (pressing Paste
// picture twice would stack a second one on it), pasted false when the clipboard held no picture.
// Only call it with a label read from the clipboard: Paste would just as well paste copied notes.
function pastePicture(eng, firstBar, lastBar) {
    var score = eng.curScore, m = score.firstMeasure;
    var result = { pasted: false, aligned: false, firstBar: firstBar, lastBar: lastBar, missing: false, already: false };
    for (var n = 1; m && n < firstBar; n++) {
        m = m.nextMeasure;
    }
    var seg = m ? m.firstSegment : null;
    while (seg && seg.segmentType !== eng.Segment.ChordRest) {
        seg = seg.nextInMeasure;
    }
    var cr = seg ? seg.elementAt(0) : null;
    if (!cr) {
        result.missing = true;
        return result;
    }
    var target = cr.notes ? cr.notes[0] : cr, onTarget = cr.notes ? target.elements : seg.annotations;   // on a rest: its segment
    for (var i = 0; i < onTarget.length; i++) {
        if (onTarget[i].type === eng.Element.IMAGE && onTarget[i].staffIdx === 0) {
            result.already = true;
            return result;
        }
    }
    score.selection.select(target);
    eng.cmd("paste");   // its own undo step: MuseScore drops the picture on the selection and selects it
    var sel = score.selection.elements, img = sel.length === 1 ? sel[0] : null;
    var anchor = img && img.type === eng.Element.IMAGE ? anchorMeasure(eng, img) : null;
    if (!anchor || !anchor.is(m)) {
        return result;
    }
    var res = alignImage(eng, img, lastBar - firstBar + 1);
    result.pasted = true;
    result.aligned = res.aligned;
    result.lastBar = res.lastBar;
    return result;
}

// The status line after Paste picture.
function pasteMessage(result) {
    if (result.missing) {
        return tr("This score has no bar %1: is the picture from another score?", result.firstBar);
    }
    if (result.already) {
        return tr("Bar %1 already has its picture: copy the next line in the picture page, or delete this one first.",
                  result.firstBar);
    }
    if (!result.pasted) {
        // MuseScore takes Paste only while the score is its current page, see isNotationPage in
        // notationactioncontroller.cpp: after another window had the focus, the score may need a click first
        return tr("MuseScore did not paste the picture: click the score once, then press Paste picture again.");
    }
    return alignMessage(result);
}
