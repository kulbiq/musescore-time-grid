// Linear (time-proportional) horizontal spacing for MuseScore Studio 4.7+.
//
// Goal: inside each system, every note position satisfies x = x0 + k * (tick - tick0),
// so a linear time scale drawn above the system lines up with the music.
//
// How (see MuseScore's horizontalspacing.cpp):
// 1. Style "spacing ratio" (measureSpacing) = 2 makes every note's spring stretch
//    proportional to its duration, so justified notes inside a bar are already linear.
// 2. What is left is a fixed extra gap wherever something sits between two notes
//    (barline, key or time signature). The segment right after a note carries a
//    "leading space" that is added to that gap outside the springs, so we feed each
//    gap's measured error back into it and re-layout until it is gone.
// 3. A system can be too dense for this: a short note would get less room than MuseScore's
//    minimum distance. There are two ways out, chosen by the caller:
//    - move bars: lock the system to all but its last bar, so that bar moves to the next line,
//      and repeat until the rest fits. Exact, but systems change and stay locked.
//    - keep bars: lock the system so its bars stay, and put the notes on the grid anyway,
//      closer than the minimum distance. Notes, barlines and signatures can overlap.
//
// The geometry is in grid.js, reading the layout in layout.js. This file writes to the score.

var PASSES = 4;            // whole-system passes before falling back to sweeps
var MAX_ROUNDS = 400;      // bar-moving rounds, each moves bars off one system
var SWEEPS = 6;            // one-gap-at-a-time sweeps for tightly packed systems

// Runs fn as one undoable command named name and returns what it returns. When fn throws, its
// changes are rolled back and the command is closed, so the score is never left mid-command.
function inCommand(score, name, fn) {
    score.startCmd(name);
    var result;
    try {
        result = fn();
    } catch (e) {
        score.endCmd(true);
        throw e;
    }
    score.endCmd();
    return result;
}

function eachMeasure(score, range, fn) {
    for (var m = score.firstMeasure; m; m = m.nextMeasure) {
        var mt = m.tick.ticks;
        if (mt >= range.t1) {
            break;
        }
        if (mt + m.ticks.ticks > range.t0) {
            fn(m);
        }
    }
}

// Removes the leading space in range { t0, t1 }. When the bar after the range is on the same line,
// its downbeat closes the range's last gap, and Make linear may have moved it and the signatures
// before it: those go too. Nothing else outside the range is touched.
function clearLeading(score, range) {
    function clear(s) {
        if (Number(s.leadingSpace) !== 0) {
            s.leadingSpace = 0;
        }
    }
    var last = null, s;
    eachMeasure(score, range, function (m) {
        for (s = m.firstSegment; s; s = s.nextInMeasure) {
            clear(s);
        }
        last = m;
    });
    var next = last && last.nextMeasure;
    if (next && sysKey(next) === sysKey(last)) {
        for (s = next.firstSegment; s && s.tick === next.tick.ticks; s = s.nextInMeasure) {
            clear(s);
        }
    }
}

function resetStretch(m) {
    if (m.userStretch !== 1) {
        m.userStretch = 1;
    }
}

// Changes the gap before point i by `change` spatium, as splitGap decides.
// Returns false when the change is too small to act on. True does not mean anything was
// written: across a barline there may be no room left.
// carrierOnly: leave a downbeat's own leading space alone, see sweep.
function applyGap(p, i, change, collapse, carrierOnly) {
    var split = p[i].carrier ? splitGap(p, i, change, collapse) : null;
    if (!split) {
        return false;
    }
    function add(seg, v) {
        if (v !== 0) {
            seg.leadingSpace = Number(seg.leadingSpace) + v;
        }
    }
    add(p[i].carrier, split.carrier);
    if (p[i].group) {
        add(p[i].group, split.group);
    }
    if (!carrierOnly) {
        add(p[i].seg, split.note);
    }
    return true;
}

// Fast correction of a whole system at once: feeds each gap's error into its carrier.
// Exact when the system has room to spare, which settles most systems in two passes.
// Expects a fresh snapshot.
function correct(sys, collapse) {
    var p = sys.points;
    if (p.length < 3) {
        return;
    }
    for (var i = 1; i < p.length; i++) {
        applyGap(p, i, gapError(p, i), collapse);
    }
}

// Slow but robust correction for a tightly packed system: fixes one gap at a time, left to
// right, with a fresh layout after every change. In a tight system a carrier also changes the
// gap after it, which makes correct() overshoot. Going in order absorbs that.
// Before a downbeat, the barline or group moves first, and the downbeat's own leading space then
// makes up what is measured to be left: how far the barline or group carries the downbeat along
// depends on MuseScore's minimum distances, and past them it does not move at all. The line is
// justified, so moving a group also shifts the downbeat the other way: a downbeat after a group
// moves alone while it can, see noteAlone.
// relayout(sys) lays out the system again.
// Returns the system's remaining error.
function sweep(sys, relayout, collapse) {
    var p = sys.points;
    for (var round = 0; round < SWEEPS; round++) {
        for (var i = 1; i < p.length; i++) {
            snapshot(sys);
            var change = gapError(p, i), downbeat = !p[i].sameBar && p[i].isNote;
            if (!p[i].group || !noteAlone(p, i, change, collapse)) {
                if (!applyGap(p, i, change, collapse, downbeat)) {
                    continue;
                }
                relayout(sys);
                if (!downbeat) {
                    continue;
                }
                change = gapError(snapshot(sys).points, i);
            }
            var rest = noteShift(p, i, change, collapse);
            if (Math.abs(rest) > TOLERANCE / 4) {
                p[i].seg.leadingSpace = Number(p[i].seg.leadingSpace) + rest;
                relayout(sys);
            }
        }
        snapshot(sys);
        if (gridError(p) < TOLERANCE) {
            break;
        }
    }
    return gridError(p);
}

// Moves bars of the first of the given systems that has any to spare to the next line, by locking
// that system to fewer bars: all but its last bar, or, when the range ends before the system
// does, the bars in the range. The bars after them flow on to the following lines.
// One system at a time, in score order: locking a later line too would strand the bar moved off
// an earlier one on a line of its own. And unlike raising the measure stretch, a lock leaves every
// spring as it was, so the lines stay in proportion.
// Returns false when no system had bars to move.
function moveBars(score, systems) {
    for (var i = 0; i < systems.length; i++) {
        var ms = systems[i].measures, keep = systems[i].endsSystem ? ms.length - 1 : ms.length;
        if (keep >= 1) {
            // unlock first: shrinking a lock would make MuseScore lock the bars it leaves on their own
            ms[0].parent.isLocked = false;
            score.makeIntoSystem(ms[0], ms[keep - 1]);
            return true;
        }
    }
    return false;
}

// Sets each system's .error and returns the systems: Infinity for the ones `skip` (a predicate)
// leaves out and, when bars may move, for those whose barlines or signatures are out of place.
function measure(systems, skip, collapse) {
    systems.forEach(function (sys) {
        sys.error = skip(sys, -1) ? Infinity : gridError(sys.points);
        // with bars kept anything goes, so only spacing that moves bars checks the barlines
        if (!collapse && !barlinesFit(sys.points)) {
            sys.error = Infinity;
        }
    });
    return systems;
}

// One attempt at the current system layout. Lays out, then corrects every system that is not
// in `skip` (a predicate). Returns the systems, each with .error set (Infinity for skipped ones).
// relayout() lays out the range, relayout(sys) one system. collapse: see splitGap.
function attempt(eng, range, relayout, skip, collapse) {
    var systems;
    for (var pass = 0; pass < PASSES; pass++) {
        relayout();
        systems = collect(eng, range);
        var todo = systems.filter(function (sys) { return !skip(sys, pass); });
        if (maxError(todo) < TOLERANCE || pass === PASSES - 1) {
            break;
        }
        todo.forEach(function (sys) {
            correct(sys, collapse);
        });
    }
    measure(systems, skip, collapse).forEach(function (sys) {
        if (sys.error >= TOLERANCE && sys.error < Infinity) {
            sweep(sys, relayout, collapse);
        }
    });
    // Every sweep lays out again, and with bars moving that can move bars between lines measured
    // before it. So every line is measured again on the final layout.
    relayout();
    return measure(collect(eng, range), skip, collapse);
}

// Makes spacing linear in range { t0, t1 } of the current score.
// options.keepBars false: bars of a too dense system move to the next line.
// options.keepBars true: every bar stays on its system and every note goes on the grid, however
// dense: notes, barlines and signatures may run into each other. Never fails: where MuseScore will
// not squeeze any further, what is left shows up in the returned error.
// Returns { error, failed }: the worst remaining error in spatium among the systems that worked,
// and the systems that could not be made linear and were left alone, as [{ firstBar, lastBar }].
// Runs as a single undoable command.
// Each change lays out only the range or the system it is in, see layoutRange: in a score of
// hundreds of bars a whole layout takes a few hundred milliseconds, and a line takes dozens of them.
function linearize(eng, range, options) {
    var score = eng.curScore, keepBars = options.keepBars, whole = false;
    function relayout(sys) {
        if (whole) {
            whole = false;
            layoutAll(eng);
        } else {
            layoutRange(eng, sys ? systemRange(sys) : range);
        }
    }
    var failed = [], err = 0, dense = {};
    // with bars kept, no system fails: what squeezing cannot close is reported as the error
    var tolerance = keepBars ? Infinity : TOLERANCE;
    return inCommand(score, "Linear spacing", function () {
        if (releaseImages(eng, range)) {
            relayout();   // released images let go of the notes they pushed, bars may come back
        }
        var systems = collect(eng, range);
        if (Number(score.style.value("measureSpacing")) !== 2) {
            recordOriginal(score);
            // The style is score-wide and would reflow every system. Lock them all first, so that
            // only the selection changes.
            for (var m = score.firstMeasure; m; m = m.nextMeasure) {
                if (!m.parent.isLocked) {
                    m.parent.isLocked = true;
                }
            }
            score.style.setValue("measureSpacing", 2);
            whole = true;   // the style changes every system
        }
        systems.forEach(function (sys) {
            sys.measures[0].parent.isLocked = keepBars;
        });
        eachMeasure(score, range, resetStretch);
        // when bars may move, systems that are too dense are not corrected: their bars move instead
        function skipDense(sys, pass) {
            if (pass === 0) {
                dense[sys.firstBar] = !keepBars && tooDense(sys.points);
            }
            return dense[sys.firstBar];
        }
        for (var round = 0; round < (keepBars ? 1 : MAX_ROUNDS); round++) {
            clearLeading(score, range);
            systems = attempt(eng, range, relayout, skipDense, keepBars);
            var bad = systems.filter(function (sys) { return sys.error >= tolerance; });
            if (keepBars || !bad.length || !moveBars(score, bad)) {
                break;
            }
        }
        // The result is measured on a layout of the whole score, as the score looks when it is opened again.
        layoutAll(eng);
        systems = measure(collect(eng, range), skipDense, keepBars);
        systems.forEach(function (sys) {
            if (sys.error < tolerance) {
                err = Math.max(err, sys.error);
            } else {
                // drop any half-finished corrections so the system looks normal again
                var ms = sys.measures, lastM = ms[ms.length - 1];
                clearLeading(score, { t0: ms[0].tick.ticks, t1: lastM.tick.ticks + lastM.ticks.ticks });
                failed.push({ firstBar: sys.firstBar, lastBar: sys.lastBar });
            }
        });
        return { error: err, failed: failed };
    });
}

// Undoes the per-bar changes in range { t0, t1 }: leading space, measure stretch and system locks.
// The score-wide spacing ratio style is left alone.
function reset(eng, range) {
    var score = eng.curScore;
    inCommand(score, "Reset linear spacing", function () {
        clearLeading(score, range);
        eachMeasure(score, range, function (m) {
            resetStretch(m);
            m.parent.isLocked = false;
        });
    });
}

// Score metadata: what the score looked like before the first Make linear, so Reset all can restore it.
// kept from the extension's first name, Time Grid, so scores spaced before the rename still reset
var ORIGINAL_TAG = "equalSpacingOriginal";

// Records the spacing ratio style and the user's own system locks, as { measureSpacing, locks },
// locks being [first bar tick, last bar tick] of each locked system. Call before changing either.
function recordOriginal(score) {
    var locks = [];
    for (var m = score.firstMeasure; m; m = m.nextMeasure) {
        var sys = m.parent;
        if (sys.isLocked && sys.firstMeasure.is(m)) {
            locks.push([m.tick.ticks, sys.lastMeasure.tick.ticks]);
        }
    }
    score.setMetaTag(ORIGINAL_TAG, JSON.stringify({
        measureSpacing: Number(score.style.value("measureSpacing")), locks: locks
    }));
}

// Undoes everything Make linear changed in the whole score: leading space, measure stretch, and,
// when the first Make linear recorded them, the spacing ratio style and the system locks.
// Images stay where they are. Returns { restored }: whether style and locks were restored.
function resetAll(eng) {
    var score = eng.curScore, whole = { t0: 0, t1: scoreEnd(score) };
    var original = score.metaTag(ORIGINAL_TAG);
    return inCommand(score, "Reset all linear spacing", function () {
        clearLeading(score, whole);
        eachMeasure(score, whole, resetStretch);
        if (original) {
            var o = JSON.parse(original);
            eachMeasure(score, whole, function (m) {
                if (m.parent.isLocked) {
                    m.parent.isLocked = false;
                }
            });
            score.style.setValue("measureSpacing", o.measureSpacing);
            layoutAll(eng);
            o.locks.forEach(function (lock) {
                var a = score.tick2measure(eng.fraction(lock[0], WHOLE_TICKS));
                var b = score.tick2measure(eng.fraction(lock[1], WHOLE_TICKS));
                if (a && b) {
                    score.makeIntoSystem(a, b);
                }
            });
            score.setMetaTag(ORIGINAL_TAG, "");
        }
        return { restored: !!original };
    });
}
