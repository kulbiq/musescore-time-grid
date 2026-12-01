// Headless check, run as a macros action on the score from tests/make_score.py:
//   mscore -j job.json --extension "musescore://extensions/time_grid?action=selftest"
// The score's last system starts with a bar of 16ths that is too dense to be linear,
// see four_with(4) in make_score.py.
var DENSE_BAR = 15;

// With bars kept, squeezing stops where MuseScore refuses to move a barline any closer to the
// note before it, which can leave a hundredth of a staff space.
var KEEP_BARS_TOLERANCE = 0.02;

function barTick(score, bar) {
    return barsRange(score, bar, bar).t0;
}

function wholeScore(score) {
    return { t0: 0, t1: scoreEnd(score) };
}

// How many times fn lays out the whole score.
function wholeLayouts(fn) {
    var n = 0, real = layoutAll;
    layoutAll = function (eng) {
        n++;
        real(eng);
    };
    try {
        fn();
    } finally {
        layoutAll = real;
    }
    return n;
}

function systemsOf(eng) {
    return collect(eng, wholeScore(eng.curScore)).map(function (sys) {
        return sys.firstBar + "-" + sys.lastBar;
    }).join(" ");
}

// The image on the first note or rest of a bar, top staff: where tests/add_image.py and Paste picture put it.
function imageOnBar(eng, bar) {
    var score = eng.curScore, t = barTick(score, bar);
    var seg = score.findSegmentAtTick(eng.Segment.ChordRest, eng.fraction(t, WHOLE_TICKS));
    var cr = seg.elementAt(0), els = cr.notes ? cr.notes[0].elements : seg.annotations;   // on a rest: its segment
    for (var i = 0; i < els.length; i++) {
        if (els[i].type === eng.Element.IMAGE) {
            return els[i];
        }
    }
    return null;
}

// How far, in spatium, an image is from where alignImage puts it over the bars in `res`:
// from their first note to the end of their time span, IMAGE_GAP above the staff.
function imageError(eng, img, res) {
    var sys = collect(eng, barsRange(eng.curScore, res.firstBar, res.lastBar))[0], p = sys.points;
    var x = img.pagePos.x, y = img.pagePos.y, b = img.bbox;
    return Math.max(Math.abs(x - p[0].x), Math.abs(x + b.width - p[p.length - 1].x),
                    Math.abs(y + b.height - (staffTop(eng, sys, 0) - IMAGE_GAP)));
}

// Aligns an image and checks it: { res, error } plus a log line.
function checkAlign(eng, label, bar, barCount) {
    var img = imageOnBar(eng, bar), res = alignImage(eng, img, barCount), err = imageError(eng, img, res);
    api.log.info("time_grid image " + label + ": " + JSON.stringify(res) + " error=" + err.toFixed(4) + "sp"
                 + " status=" + alignMessage(res));
    return res.aligned && err < TOLERANCE;
}

function selftest() {
    var eng = api.engraving, score = eng.curScore, whole = wholeScore(score);

    // the freshly dropped images push their notes away: aligning must undo that first, and
    // everything after must come out exactly as on a score without them
    var ok = checkAlign(eng, "dropped on bar 1, whole system", 1, 0);
    ok = checkAlign(eng, "dropped on dense bar 15, 2 bars", DENSE_BAR, 2) && ok;
    var beforeDense = { t0: 0, t1: barTick(score, DENSE_BAR) };
    var before = maxError(collect(eng, beforeDense));

    // bars 2-3 only: one system closed by its final barline, one by the next note.
    // While it is corrected, a line lays out only itself: the whole score is laid out once for the
    // new spacing ratio and once to measure the result. In a long score a whole layout takes
    // a few hundred milliseconds, and correcting a line takes dozens of layouts.
    var part, partWhole = wholeLayouts(function () {
        part = linearize(eng, { t0: WHOLE_TICKS, t1: 3 * WHOLE_TICKS }, { keepBars: true });
    });

    // keep bars: no bar may change system, and every bar must be linear, the dense one too:
    // its notes, barline and signatures may run into each other
    var systems = systemsOf(eng);
    var kept = linearize(eng, whole, { keepBars: true });
    var keptError = maxError(collect(eng, whole));
    var keptSystems = systemsOf(eng);

    // move bars: everything must be linear, and the dense system must have lost bars
    var mv = linearize(eng, whole, { keepBars: false });
    var mvError = maxError(collect(eng, whole));
    var mvSystems = systemsOf(eng);

    api.log.info("time_grid selftest: before=" + before.toFixed(3) + "sp partial=" + JSON.stringify(part)
                 + " whole layouts=" + partWhole
                 + " keepBars=" + JSON.stringify(kept) + " err=" + keptError.toFixed(4) + " systems=" + systems + " -> " + keptSystems
                 + " move=" + JSON.stringify(mv) + " err=" + mvError.toFixed(4) + " systems=" + mvSystems);
    ok = ok && before > 1 && part.failed.length === 0 && part.error < TOLERANCE && partWhole <= 2
        && kept.failed.length === 0 && keptError < KEEP_BARS_TOLERANCE && keptSystems === systems
        && mv.failed.length === 0 && mvError < TOLERANCE && mvSystems !== systems;

    // what the dialog shows: one row per system, each moving forward in time and space
    var rows = describe(eng, whole);
    api.log.info("time_grid dialog: rows=" + rows.length + " first=" + JSON.stringify(rows[0])
                 + " status=" + resultMessage(eng, mv));
    ok = ok && rows.length === mvSystems.split(" ").length && rows.every(function (r) {
        return r.x1Mm > r.x0Mm && r.end > r.start;
    });

    // bars moved, so align again, over two bars this time: verify checks it after reloading
    ok = checkAlign(eng, "bar 1 after spacing, 2 bars", 1, 2) && ok;
    if (!ok) {
        throw new Error("time_grid selftest FAILED");
    }
}

// Second half of the headless check: run on the score saved by selftest,
// to prove the spacing survives a save and reload.
function verify() {
    var eng = api.engraving;
    var score = eng.curScore, whole = wholeScore(score);
    var err = maxError(collect(eng, whole));
    var imgError = imageError(eng, imageOnBar(eng, 1), { firstBar: 1, lastBar: 2 });
    api.log.info("time_grid verify: reloaded error=" + err.toFixed(4) + "sp");
    api.log.info("time_grid verify: reloaded image error=" + imgError.toFixed(4) + "sp");

    // Reset all: the score as before the first Make linear (make_score.py's score has no locks)
    var original = JSON.parse(score.metaTag(ORIGINAL_TAG));
    var reset = resetAll(eng), leading = 0, stretched = 0, locked = 0;
    for (var m = score.firstMeasure; m; m = m.nextMeasure) {
        stretched += m.userStretch !== 1 ? 1 : 0;
        locked += m.parent.isLocked ? 1 : 0;
        for (var s = m.firstSegment; s; s = s.nextInMeasure) {
            leading += Number(s.leadingSpace) !== 0 ? 1 : 0;
        }
    }
    var spacing = Number(score.style.value("measureSpacing"));
    api.log.info("time_grid verify: reset all " + JSON.stringify(reset) + " spacing=" + spacing
                 + " (was " + original.measureSpacing + ") leading=" + leading + " stretched=" + stretched
                 + " locked=" + locked + " status=" + resetAllMessage(reset));
    var resetOk = reset.restored && spacing === original.measureSpacing && original.locks.length === 0
        && leading === 0 && stretched === 0 && locked === 0 && score.metaTag(ORIGINAL_TAG) === "";

    // an image dropped but not aligned pushes the notes after it, bars 2 and on leave the line:
    // Make linear must take it out of automatic placement first, as Align image does
    var img = imageOnBar(eng, 1);
    score.startCmd("Drop image again");
    img.autoplace = true;   // as dropped: on its note, taking part in automatic placement
    img.offsetX = 0;
    img.offsetY = 0;
    score.endCmd();
    var pushed = systemsOf(eng);
    var dropped = linearize(eng, barsRange(score, 1, 2), { keepBars: false });
    var droppedError = maxError(collect(eng, barsRange(score, 1, 2)));
    api.log.info("time_grid verify: dropped image " + JSON.stringify(dropped) + " err=" + droppedError.toFixed(4)
                 + " autoplace=" + img.autoplace + " systems=" + pushed + " -> " + systemsOf(eng));
    var droppedOk = dropped.failed.length === 0 && droppedError < TOLERANCE && !img.autoplace;

    // a time signature change in the middle of a line, between bars 8 and 9: barline, signature and
    // downbeat must move together, and the downbeat must not end up under the signature
    var sigBars = barsRange(score, 8, 9);
    score.startCmd("Bars 8 and 9 on one line");
    score.makeIntoSystem(score.tick2measure(eng.fraction(sigBars.t0, WHOLE_TICKS)),
                         score.tick2measure(eng.fraction(barTick(score, 9), WHOLE_TICKS)));
    score.endCmd();
    var sig = linearize(eng, sigBars, { keepBars: true });
    var sigLine = collect(eng, sigBars), sigError = maxError(sigLine);
    var sigFits = sigLine.length === 1 && barlinesFit(sigLine[0].points);
    api.log.info("time_grid verify: time signature mid-line " + JSON.stringify(sig) + " err=" + sigError.toFixed(4)
                 + " fits=" + sigFits + " systems=" + systemsOf(eng));
    droppedOk = droppedOk && sig.failed.length === 0 && sigError < TOLERANCE && sigFits;
    if (!(err < TOLERANCE && imgError < TOLERANCE && resetOk && droppedOk)) {
        throw new Error("time_grid verify FAILED");
    }
}

// Headless helper: makes the whole score linear and logs the outcome.
//   mscore -j job.json --extension "musescore://extensions/time_grid?action=all"
function all() {
    var eng = api.engraving;
    var res = linearize(eng, wholeScore(eng.curScore), { keepBars: false });
    api.log.info("time_grid all: systems=" + systemsOf(eng) + " result=" + JSON.stringify(res)
                 + " lines=" + lineReport(eng));
}

// Each system as bars:error in spatium, with ! where a barline or signature is out of its place.
function lineReport(eng) {
    return collect(eng, wholeScore(eng.curScore)).map(function (sys) {
        return sys.firstBar + "-" + sys.lastBar + ":" + gridError(sys.points).toFixed(3)
            + (barlinesFit(sys.points) ? "" : "!");
    }).join(" ");
}

// Headless check on tests/gui.mscz, a score saved from MuseScore's own window:
//   mscore -j job.json --extension "musescore://extensions/time_grid?action=keepall"
// With bars kept, any spacing is allowed, so no system may be left unchanged.
function keepAll() {
    var eng = api.engraving, whole = wholeScore(eng.curScore);
    var res = linearize(eng, whole, { keepBars: true });
    var err = maxError(collect(eng, whole));
    api.log.info("time_grid keepall: " + JSON.stringify(res) + " err=" + err.toFixed(4) + "sp lines=" + lineReport(eng)
                 + " status=" + resultMessage(eng, res));
    if (res.failed.length || !(err < KEEP_BARS_TOLERANCE)) {
        throw new Error("time_grid keepall FAILED");
    }
}

// How many segments of the score have leading space.
function leadingCount(score) {
    var n = 0;
    for (var m = score.firstMeasure; m; m = m.nextMeasure) {
        for (var s = m.firstSegment; s; s = s.nextInMeasure) {
            n += Number(s.leadingSpace) !== 0 ? 1 : 0;
        }
    }
    return n;
}

// Headless check on the score from tests/make_edge_score.py, of what sits between notes in the
// middle of a line: time signature, key and clef changes, repeats, many accidentals.
//   mscore -j job.json --extension "musescore://extensions/time_grid?action=edges"
function edges() {
    var eng = api.engraving, score = eng.curScore, whole = wholeScore(score);

    // keep bars: every line linear, however much has to overlap
    var systems = systemsOf(eng);
    var kept = linearize(eng, whole, { keepBars: true });
    var keptError = maxError(collect(eng, whole));
    api.log.info("time_grid edges keep: " + JSON.stringify(kept) + " err=" + keptError.toFixed(4) + " lines=" + lineReport(eng));
    var ok = kept.failed.length === 0 && keptError < KEEP_BARS_TOLERANCE && systemsOf(eng) === systems;
    resetAll(eng);

    // a selection that ends inside a line: Make linear may move the downbeat after it, so Reset on
    // the same selection must take that back too, and leave no leading space anywhere
    var part = barsRange(score, 2, 3);
    linearize(eng, part, { keepBars: true });
    reset(eng, part);
    var left = leadingCount(score);
    api.log.info("time_grid edges reset bars 2-3: leading space left on " + left + " segments");
    ok = ok && left === 0;
    resetAll(eng);

    // a command that throws must leave the score as it was, and closed for the next command
    var thrown = false;
    try {
        inCommand(score, "Fails", function () {
            score.firstMeasure.lastSegment.leadingSpace = 1;
            throw new Error("on purpose");
        });
    } catch (e) {
        thrown = true;
    }
    var rolledBack = leadingCount(score) === 0;
    reset(eng, part);   // a new command must work
    api.log.info("time_grid edges command that throws: thrown=" + thrown + " rolled back=" + rolledBack);
    ok = ok && thrown && rolledBack;

    // two bars that fit on one line must stay on it with bars moving: the change between them may
    // not count as too dense or out of place
    [[2, 3, "time signature"], [6, 7, "clef in the middle of a bar"], [9, 10, "start repeat"],
     [11, 12, "end and start repeat"]].forEach(function (c) {
        var range = barsRange(score, c[0], c[1]);
        score.startCmd("Bars " + c[0] + "-" + c[1] + " on one line");
        score.makeIntoSystem(score.tick2measure(eng.fraction(range.t0, WHOLE_TICKS)),
                             score.tick2measure(eng.fraction(barTick(score, c[1]), WHOLE_TICKS)));
        score.endCmd();
        var res = linearize(eng, range, { keepBars: false }), line = collect(eng, range);
        var fine = res.failed.length === 0 && line.length === 1 && maxError(line) < TOLERANCE && barlinesFit(line[0].points);
        api.log.info("time_grid edges " + c[2] + ": " + JSON.stringify(res) + " lines=" + lineReport(eng) + (fine ? "" : " FAILED"));
        ok = ok && fine;
        resetAll(eng);
    });

    // move bars: everything linear, nothing out of place
    var mv = linearize(eng, whole, { keepBars: false }), lines = collect(eng, whole);
    var fits = lines.every(function (sys) { return barlinesFit(sys.points); });
    api.log.info("time_grid edges move: " + JSON.stringify(mv) + " lines=" + lineReport(eng));
    ok = ok && mv.failed.length === 0 && maxError(lines) < TOLERANCE && fits;
    if (!ok) {
        throw new Error("time_grid edges FAILED");
    }
}

// Headless helper for tools/make_figure.py: spaces the score linearly, aligns the image on bar 1 to
// the whole first system and logs where the figure in the dialog's help shows what, in spatium.
//   mscore -j job.json --extension "musescore://extensions/time_grid?action=figure"
function figure() {
    var eng = api.engraving, score = eng.curScore, whole = wholeScore(score);
    score.startCmd("Narrow page");   // a short line, so the staff is large in the small figure
    score.style.setValue("pageWidth", 4.6);
    score.style.setValue("pagePrintableWidth", 4);
    score.endCmd();
    linearize(eng, whole, { keepBars: false });
    var img = imageOnBar(eng, 1);
    alignImage(eng, img, 0);
    var sys = collect(eng, whole)[0], p = sys.points, last = p[p.length - 1];
    var line = sys.measures[0].firstSegment.parent.parent.pagePos;   // the system
    var chord = score.findSegmentAtTick(eng.Segment.ChordRest, eng.fraction(p[0].t, WHOLE_TICKS)).elementAt(0);
    api.log.info("time_grid figure: " + JSON.stringify({
        mm: mmPerSpatium(score), left: line.x, from: p[0].x, to: last.x, beats: (last.t - p[0].t) / 480,
        pictureTop: img.pagePos.y, pictureBottom: img.pagePos.y + img.bbox.height,
        staffTop: chord.pagePos.y, staffBottom: chord.pagePos.y + 4
    }));
}

// Headless checks of Paste picture. tests/run.sh first puts a 400 x 60 picture and its label on the
// clipboard, as the picture page does:
//   mscore -j job.json --extension "musescore://extensions/time_grid?action=paste"
// Onto bar 3 over two bars, it starts with a note, and onto bar 5, made to start with a rest.
var PASTED = [[3, 4], [5, 5]];

function pasteCheck() {
    var eng = api.engraving, score = eng.curScore;
    var notes = score.findSegmentAtTick(eng.Segment.ChordRest, eng.fraction(barTick(score, 5), WHOLE_TICKS))
        .elementAt(0).notes;
    for (var i = 0; i < notes.length; i++) {
        score.selection.select(notes[i], i > 0);
    }
    eng.cmd("delete");   // a chord without notes becomes a rest
    var ok = !score.findSegmentAtTick(eng.Segment.ChordRest, eng.fraction(barTick(score, 5), WHOLE_TICKS))
        .elementAt(0).notes;
    PASTED.forEach(function (bars) {
        var res = pastePicture(eng, bars[0], bars[1]), img = imageOnBar(eng, bars[0]);
        var err = img ? imageError(eng, img, res) : Infinity, ratio = img ? img.imageWidth / img.imageHeight : 0;
        api.log.info("time_grid paste bars " + bars.join("-") + ": " + JSON.stringify(res) + " error=" + err.toFixed(4)
                     + "sp ratio=" + ratio.toFixed(3) + " status=" + pasteMessage(res));
        ok = ok && res.pasted && res.aligned && err < TOLERANCE && Math.abs(ratio - 400 / 60) < 0.01;
    });
    // pressed twice: the bar has its picture, a second one must not be stacked on it
    var twice = pastePicture(eng, 3, 4);
    api.log.info("time_grid paste bars 3-4 again: " + JSON.stringify(twice) + " status=" + pasteMessage(twice));
    ok = ok && twice.already && !twice.pasted;
    // as dropped on the rest by hand: Make linear must take it out of automatic placement too
    var onRest = imageOnBar(eng, 5);
    score.startCmd("Drop image on a rest");
    onRest.autoplace = true;
    score.endCmd();
    linearize(eng, barsRange(score, 5, 5), { keepBars: true });
    api.log.info("time_grid paste: image on a rest after Make linear autoplace=" + onRest.autoplace);
    ok = ok && !onRest.autoplace;
    alignImage(eng, onRest, 1);   // back in place for pasteReload
    var gone = pastePicture(eng, 999, 999);
    api.log.info("time_grid paste bar 999: " + JSON.stringify(gone) + " status=" + pasteMessage(gone));
    if (!(ok && gone.missing && !gone.pasted)) {
        throw new Error("time_grid paste FAILED");
    }
}

// The score pasteCheck saved, reloaded: the pasted pictures must still be there and in place.
function pasteReload() {
    var eng = api.engraving, ok = true;
    PASTED.forEach(function (bars) {
        var img = imageOnBar(eng, bars[0]);
        var err = img ? imageError(eng, img, { firstBar: bars[0], lastBar: bars[1] }) : Infinity;
        api.log.info("time_grid paste reloaded bars " + bars.join("-") + ": error=" + err.toFixed(4) + "sp");
        ok = ok && err < TOLERANCE && img.bbox.width > 0;
    });
    if (!ok) {
        throw new Error("time_grid paste reload FAILED");
    }
}

// With only the label on the clipboard and no picture, Paste picture must leave the score alone.
function pasteNothing() {
    var eng = api.engraving, score = eng.curScore;
    var res = pastePicture(eng, 3, 4);
    var cr = score.findSegmentAtTick(eng.Segment.ChordRest, eng.fraction(barTick(score, 3), WHOLE_TICKS)).elementAt(0);
    api.log.info("time_grid paste nothing: " + JSON.stringify(res) + " status=" + pasteMessage(res));
    if (res.pasted || imageOnBar(eng, 3) || !cr.notes) {
        throw new Error("time_grid paste nothing FAILED");
    }
}
