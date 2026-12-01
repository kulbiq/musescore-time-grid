# Time Grid

[![Tests](https://github.com/kulbiq/musescore-time-grid/actions/workflows/tests.yml/badge.svg)](https://github.com/kulbiq/musescore-time-grid/actions/workflows/tests.yml)

A MuseScore Studio extension that puts your notes on an even time grid, so a waveform or spectrogram of the recording lines up with the music.

![Two bars spaced by Time Grid, with a waveform aligned above them](time_grid/figure.png)

A note twice as long gets twice the room, and every beat is the same distance apart, across barlines too.

## Install

You need MuseScore Studio 4.7 or newer.
So far it has only been tested on macOS; it should work on Windows and Linux too, and reports are welcome.

1. Download `time_grid-<version>.mext` from the [Releases](../../releases) page.
2. Drag it onto the MuseScore window.
3. Go to Home > Plugins and enable **Time Grid**.

To update, drag the newer `.mext` file onto MuseScore the same way.

## Use

Open it from Plugins > Time Grid.
The window stays open and follows what you select in the score.
The **?** button shows a short help.

- **Make linear:** select some bars or whole systems and press it.
- **Keep bars on their line:** when a line is too dense for even spacing, its last bars normally move to the next line.
  Check this to keep them; notes and signatures may then overlap.
- **Reset** undoes the selection, **Reset all** puts the whole score back as it was.

The table shows, for each line, when it starts and ends and where (From and To, in millimetres from the left page edge).

### Waveforms and spectrograms

The picture page makes them from your recording, one per line, and hands them to Time Grid through the clipboard.
It comes with the extension and opens in your browser; the recording stays on your computer.

1. Space the bars first, then select them, press **Picture page** and **Copy times**.
2. Paste into the page and choose the recording (WAV and MP3 of any length work well).
3. Press **Copy picture** in the page, then **Paste picture** in Time Grid.
   The picture lands on the first bar of its line, aligned.
4. Go back to the page for the next line.
   In Chrome and Edge, coming back copies it by itself; in other browsers, press **Copy picture** again.
   Any return to the page moves on a line: the line buttons go back to one.

A picture from anywhere else works too:

1. Drag the picture file onto the bar where it should start.
2. Click the picture.
3. Press **Align to whole system**, or pick a number of bars and press **Align to bars**.

The picture is scaled to run exactly from the first note to the end of those bars, just above the staff.
After changing the spacing, align the picture again.
If the picture runs into the line above, add space above the staff, for example with a staff spacer.

### Good to know

- Make linear sets the score's spacing ratio (Format > Style) to 2 and locks systems, so the rest of the score keeps its layout.
  Reset all restores both.
- Times ignore repeats.
- On a long score, Make linear takes about a second a line.
- The window speaks English and Polish, following MuseScore's language.

## For developers

- `./install.sh` builds the extension into MuseScore's extensions folder (macOS).
  Remove an installed `.mext` copy first: both have the same name in MuseScore.
  `tests/run.sh` installs a copy of its own under another name, so it tests this code whatever is installed.
  The files in `time_grid/src` are joined into one `core.js`.
- `node --test tests/*.test.js tests/*.test.mjs` runs the unit tests, `tests/run.sh` the end-to-end tests in the real MuseScore.
  GitHub Actions runs both on pushes to main and on pull requests, the end-to-end tests on macOS with the MuseScore version set in `.github/workflows/tests.yml`.
- The picture page is `web/index.html` with `web/style.css` and one plain script per concern in `web/src`, each described at its top: reading WAV and MP3, drawing, the texts shared with the extension, and `page.js` wiring them to the page.
  They are plain scripts, not modules, because the extension opens the page from disk, where browsers do not load modules.
  `install.sh` puts them all into one `pictures.html` with `tools/build_page.py`.
- `node --test tests/web_e2e.mjs` checks the picture page in headless Chrome: MP3 and FLAC decoding, and the round trip through the clipboard.
  It needs Google Chrome and ffmpeg (`CHROME` names another Chrome); GitHub Actions runs it on Linux.
  Test helpers live in `tests/lib`.
- The page and the extension talk through the clipboard, see `time_grid/src/clipboard.js`: MuseScore 4.7 gives extensions no other way to load a picture.
  `tests/run.sh` checks Paste picture with a picture put on the clipboard, so it replaces whatever was there.
- `tools/release.sh` builds the release file, a zip with `manifest.json` at its root named `.mext`, which MuseScore installs when it is dropped on its window.
  It holds the picture page, `web/index.html`, as `pictures.html`.
  CI builds it on every run (the `time_grid-mext` artifact, to try a change before it is released).
  To release, raise `version` in `time_grid/manifest.json`, then push an annotated tag `v<version>` whose message is the release notes: the Release workflow builds the `.mext` and publishes the release.
  `tools/make_figure.py` renders the help figure.
- How it works is described at the top of each file in `time_grid/src`, starting with `linearize.js`.
- Translations live in `time_grid/src/i18n.js`; the unit tests report every missing text.

## License

GPL-3.0, like MuseScore itself: see [LICENSE](LICENSE).
