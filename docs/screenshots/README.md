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
| `10-test-run.png` | The header and summary of the builder's full test run of 0.1.0 (at commit 6562903): typecheck, 84 unit and CLI tests, 9 browser checks, 283 GDScript unit checks and 17 demo checks, parity 112 of 112. `tests/last-run.txt` now holds the review's run of 0.2.0, shown in `review-test-run.png` | `npm run test:all`, then `node "$RONIN_ROOT/tools/termshot.mjs" --out docs/screenshots/10-test-run.png --cwd . --title "npm run test:all: the header and summary of tests/last-run.txt" -- "head -n 4 tests/last-run.txt && tail -n 9 tests/last-run.txt"` |

## Review captures (2026-12-25)

Taken by the independent review (verify agent, wave 2) on the same machine, after its fixes, from commit
1246cf5 (version 0.2.0). Each picture was opened and checked after capture.

| File | What it shows | Command |
| --- | --- | --- |
| `review-parity-corpus.png` | Parity beyond the bundled presets: 118 presets the parity test never saw (32 generated, 19 mutated, 40 drawn from the schema ranges, 20 hand-made extremes, 7 that exercise the loudness correction) at 8, 22.05, 44.1, 48, 96 and 192 kHz, rendered by Godot 4.5.1 and by Node: 708 of 708 identical in float64 samples and in 16-bit PCM | `node "$RONIN_ROOT/tools/termshot.mjs" --out docs/screenshots/review-parity-corpus.png --cwd . --timeout-s 600 --title "review: parity on 118 presets outside the bundled set, at six sample rates (8 to 192 kHz)" -- "node scripts/parity-corpus.ts && node scripts/parity.ts --presets scratch/parity-corpus --rates 8000,22050,44100,48000,96000,192000 --summary"` |
| `review-test-run.png` | The review's full test run of 0.2.0 at 1246cf5: typecheck, 89 unit and CLI tests, 10 browser checks, 290 GDScript checks and 17 demo checks, parity 112 of 112 | `npm run test:all`, then `node "$RONIN_ROOT/tools/termshot.mjs" --out docs/screenshots/review-test-run.png --cwd . --title "review: npm run test:all at 1246cf5, the header and summary of tests/last-run.txt" -- "head -n 4 tests/last-run.txt && tail -n 9 tests/last-run.txt"` |
| `review-web-hit.png` | The 0.2.0 web tool with the Body Blow hit: brown-noise voice, waveform and spectrum, readouts (181 ms, peak -3.6 dBFS, -18.0 LUFS, normalisation gain -3.4 dB, 5.0 ms to render) | `npm run build`, `node dist/cli/main.js serve --port 47346` (stopped afterwards), then `node "$RONIN_ROOT/tools/shot-web.mjs" --url "http://127.0.0.1:47346/?mute=1&preset=hit/body-blow" --out docs/screenshots/review-web-hit.png --width 1440 --height 900 --wait-for "body[data-ready=true]" --wait-ms 600 --fail-on-error` |
| `review-godot-ambience-loop.png` | The Godot demo with the 0.2.0 GDScript runtime, windowed at 1600 x 900: Rain on Glass playing as a forward loop (0 to 172 100, -18.0 LUFS), the library rendered on one thread (56 presets, 53.1 s of audio in 5.07 s of GDScript time) | `cd godot && bash "$GODOT_ISO" --path . --resolution 1600x900 --audio-driver Dummy -- --ronin-shots="<absolute folder>"`; the tour's `godot-3-ambience-loop.png`, copied here |

## Wave 3 captures (2026-12-26)

Taken by the wave-3 hygiene pass on the same machine, from commit 0df5899 (version 0.3.0). Each picture was
opened and checked after capture.

| File | What it shows | Command |
| --- | --- | --- |
| `wave3-web-length-readout.png` | The 0.3.0 web tool with the Body Blow hit at 48 kHz: the preset list now gives each sound the length the Length readout shows after the render (Body Blow 181 ms in both, Shield Block 251 ms with its delay echoes). `review-web-hit.png` above is the same page in 0.2.0, whose list said 180 ms and 130 ms | `npm run build`, `node dist/cli/main.js serve --port 47346` (stopped by its process id afterwards), then `node "$RONIN_ROOT/tools/shot-web.mjs" --url "http://127.0.0.1:47346/?mute=1&preset=hit/body-blow" --out docs/screenshots/wave3-web-length-readout.png --width 1440 --height 900 --wait-for "body[data-ready=true]" --wait-ms 600 --fail-on-error` |
| `wave3-validator-parity.png` | The validator parity test: 3 084 preset files read by the TypeScript validator and by the 0.3.0 Godot runtime, every group in agreement: 3 084 of 3 084 decisions, 2 079 of 2 079 accepted presets identical bit for bit, 434 of 434 content refusals naming the same fields | `node "$RONIN_ROOT/tools/termshot.mjs" --out docs/screenshots/wave3-validator-parity.png --cwd . --title "npm run parity:validator at 0.3.0: 3 084 preset files read by the TypeScript validator and the Godot runtime" -- "node scripts/validator-parity.ts"` |
| `wave3-validator-parity-0.2.0.png` | The same corpus against the 0.2.0 addon (the "before"): 133 files differ, 47 of them in the decision. The "exit 0" in the corner is the exit code of the `sed` and `cut` the output was piped through; the test itself exited 1 | the 0.2.0 addon extracted to `scratch/addon-0.2.0` (`git archive e37bbd0 godot/project.godot godot/addons \| tar -x -C scratch/addon-0.2.0 --strip-components=1`, plus a copy of `godot/tests/validator_parity.gd` in its `tests/`), then `node "$RONIN_ROOT/tools/termshot.mjs" --out docs/screenshots/wave3-validator-parity-0.2.0.png --cwd . --title "the same corpus against the 0.2.0 Godot addon (before): the summary and the first differences" -- "node scripts/validator-parity.ts --godot-project=scratch/addon-0.2.0 \| sed -n '1,30p' \| cut -c1-190"` |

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
