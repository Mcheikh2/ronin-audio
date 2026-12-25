# Screenshots

Every picture here is a capture of the running software, taken on 2026-12-25 on Windows 11 with the
studio's capture tools. No picture is a mock-up or was edited. Each one was opened and checked after
capture.

The commands run from the project folder. `$RONIN_ROOT` is the RONIN Labs workspace
(`source tools/env.sh` sets it, and `$GODOT_ISO`). Outside the studio, use any screenshot tool on the
same pages.

## Web tool (01 to 04)

Built and served from the release build:

```sh
npm run build
node dist/cli/main.js serve --port 47340        # left running while capturing
```

Each capture is one page load in headless Chrome 159 at 1440 x 900, with sound muted (`?mute=1`), taken
600 ms after the first render finished (`body[data-ready=true]`). `--fail-on-error` makes the capture
fail if the page logs an error; none did.

| File | What it shows | Command |
| --- | --- | --- |
| `01-editor-laser.png` | The editor with the Coil Snap laser preset: the waveform on the oscilloscope screen, the spectrum, the readouts (261 ms, -18.0 LUFS), and the first voice's knobs and faders | `node "$RONIN_ROOT/tools/shot-web.mjs" --url "http://127.0.0.1:47340/?mute=1&preset=laser/coil-snap" --out docs/screenshots/01-editor-laser.png --width 1440 --height 900 --wait-for body[data-ready=true] --wait-ms 600 --fail-on-error` |
| `02-spectrogram.png` | The Power Up Rise pickup with the analyser in spectrogram mode: its arpeggio climbs in steps | the same with `--url "http://127.0.0.1:47340/?mute=1&preset=pickup/power-up-rise&view=spectrogram" --out docs/screenshots/02-spectrogram.png` |
| `03-preset-browser-effects.png` | The explosion category in the preset browser, with the three-voice Debris Rumble and the effects page (distortion, bit crusher, delay) | the same with `--url "http://127.0.0.1:47340/?mute=1&preset=explosion/debris-rumble&page=fx" --out docs/screenshots/03-preset-browser-effects.png` |
| `04-master-loop.png` | The Ocean Swell ambience on the master page: loudness normalisation, target and ceiling, and the seamless loop with its crossfade; the waveform marks the loop | the same with `--url "http://127.0.0.1:47340/?mute=1&preset=ambience/ocean-swell&page=master" --out docs/screenshots/04-master-loop.png` |

## Godot demo (05 to 07)

The demo project in `godot/`, rendering with the GDScript runtime in Godot 4.5.1, in a 1600 x 900
window. Its capture tour waits until all 56 presets have rendered on the background thread, then plays
sounds and saves three frames through the RoninCapture helper:

```sh
cd godot
bash "$GODOT_ISO" --path . --resolution 1600x900 --audio-driver Dummy -- --ronin-shots="<absolute folder>"
# outside the studio: godot --path . --resolution 1600x900 -- --ronin-shots="<absolute folder>"
```

The tour saves `godot-1-laser.png`, `godot-2-explosion-pad.png` and `godot-3-ambience-loop.png`, copied
here under the names below. The Dummy audio driver keeps the capture silent; the players still run, so the
playheads move.

| File | What it shows |
| --- | --- |
| `05-godot-demo-laser.png` | Coil Snap chosen and playing: the waveform of the GDScript render with the playhead at 51 ms, its readouts (0.261 s, -18.0 LUFS, 14.6 ms to render), and the library panel: 56 presets, 53.1 s of audio rendered in 5.81 s of GDScript time |
| `06-godot-demo-pad.png` | Key 5 fired: the explosion pad lights up and plays Barrel Burst |
| `07-godot-demo-loop.png` | The Rain on Glass ambience playing as a forward loop (`LOOP 0-172 100`), with the loop end marked on the screen; the level is even across the whole loop |

## Terminal captures (08 to 10)

Real command output, rendered by the studio's `termshot` tool. The picture shows the command, the folder,
the exit code and the capture time.

| File | What it shows | Command |
| --- | --- | --- |
| `08-cli-batch.png` | A batch of the laser preset folder at 44.1 kHz, then six generated pickups (seeds 1 to 6) at 48 kHz, and the start of their `manifest.json` with seed, preset hash and WAV hash | `node "$RONIN_ROOT/tools/termshot.mjs" --out docs/screenshots/08-cli-batch.png --cwd . --title "ronin-audio batch: a preset folder, then seeds 1-6 of the pickup generator" -- "node src/cli/main.ts batch presets/laser -o scratch/sfx/laser --rate 44100 && node src/cli/main.ts batch --random pickup --seeds 1-6 -o scratch/sfx/pickup && head -n 27 scratch/sfx/pickup/manifest.json"` (`scratch/sfx` must not exist yet: the batch never overwrites files) |
| `09-parity-report.png` | The parity test: all 56 presets at 44.1 and 48 kHz rendered by Godot 4.5.1 and by Node, 112 of 112 renders identical in float64 samples and in 16-bit PCM, with render times per category | `node "$RONIN_ROOT/tools/termshot.mjs" --out docs/screenshots/09-parity-report.png --cwd . --title "parity: GDScript runtime in Godot 4.5.1 against the TypeScript renderer, 56 presets x 2 rates" -- "node scripts/parity.ts --summary"` |
| `10-test-run.png` | The header and summary of the full test run saved in `tests/last-run.txt`: typecheck, 84 unit and CLI tests, 9 browser checks, 283 GDScript unit checks and 17 demo checks, parity 112 of 112 | `npm run test:all`, then `node "$RONIN_ROOT/tools/termshot.mjs" --out docs/screenshots/10-test-run.png --cwd . --title "npm run test:all: the header and summary of tests/last-run.txt" -- "head -n 4 tests/last-run.txt && tail -n 9 tests/last-run.txt"` |

## Rejected and redone

* Early web captures had time-axis labels that ran into the end label (for example "400 ms" over
  "432 ms"), and long sounds were labelled in thousands of milliseconds. The label code was fixed
  (`app/src/views.ts`) and the pictures were taken again.
* After the text colours were raised to 4.5:1 contrast, all web and Godot captures were taken again so
  that they show the released palette. The arpeggio field's hint then looked like a value ("0 4 7 12"),
  so it now reads "none, e.g. 0 4 7 12".
* An early Godot capture showed the key help running into the category list and over-spaced letters in
  the preset readout; the layout and fonts were fixed and the tour run again.
* The first captures of the Rain on Glass loop (07) showed its level dipping in the first half second, the
  loop's crossfade. It was a real defect of the ambience presets ([DECISIONS D11](../DECISIONS.md)). After
  the fix, all web and Godot captures were taken again from the final build.
