# Ronin Audio

A procedural sound-effect generator for games, with a deterministic core: one small JSON preset renders
to the same samples, bit for bit, in the web editor, in the command-line batch tool and in Godot.

![The editor with the Coil Snap laser preset: oscilloscope waveform, spectrum, readouts and the voice controls](docs/screenshots/01-editor-laser.png)

You shape a sound with oscillators, envelopes, pitch slides, arpeggios, a resonant filter and a few
effects, or let a seeded generator make one for a category (hit, jump, pickup, laser, explosion, UI
click, footstep, ambience). Ronin Audio renders it, matches its loudness to the rest of your sounds, and
exports a 16-bit WAV. The same preset can be rendered in bulk by the CLI, or at run time by a GDScript
addon inside a Godot game.

**Who it is for:** game developers and jam teams who want sound effects they can tweak, generate in
batches, reproduce exactly from a seed, and ship as kilobyte presets instead of WAV files.

## Why another sfxr?

sfxr and its descendants (bfxr2, jsfxr, jfxr, ZzFX, ChipTone) are free, loved and mostly well maintained.
If you want the widest choice of synths, use them. Ronin Audio is narrower and goes after a few gaps that
the research for this project found ([notes](docs/DECISIONS.md#d1-scope)):

* **The same samples everywhere.** The renderer uses only exactly-rounded arithmetic and its own sine,
  exp2 and log2, never `Math.sin` or Web Audio, so Node, Chrome and a GDScript port agree to the last
  bit. This is measured, not assumed: the parity test renders all 56 bundled presets at 44.1 and 48 kHz
  in Godot 4.5.1 and in Node and found **112 of 112 renders identical**
  ([report](docs/parity-report.json), [capture](docs/screenshots/09-parity-report.png)). The
  independent review compared 118 more presets (generated, mutated, random, extremes) at six rates from
  8 to 192 kHz: **708 of 708 identical** ([capture](docs/screenshots/review-parity-corpus.png)).
* **Rendering at run time in Godot**, from presets of 0.3 to 1.3 KB of JSON, with measured cost.
* **Levels that match.** Every sound is normalised to a loudness target (-18 LUFS by default, measured
  BS.1770-style, with a defined result for sounds shorter than 400 ms) under a sample-peak ceiling
  (-1 dBFS), so a 60 ms blip and a 3 s explosion sit at comparable levels.
* **Clean files, enforced by tests.** Band-limited saw and square waves, no clipped samples, no DC offset,
  silent first and last samples (no clicks), seamless loop seams; a test checks each of these on every
  bundled preset at both sample rates.
* **Reproducible batches.** The CLI renders a preset folder, a range of generator seeds or mutations of
  a preset, and writes a manifest with each file's seed, preset hash and WAV hash. Re-running gives
  byte-identical files.
* **Seamless loops** for ambience, with loop points in the WAV `smpl` chunk and on Godot's
  `AudioStreamWAV`, and a test that the level stays even across the seam.
* **A keyboard-accessible editor**: every knob and fader is a labelled slider with arrow, Page and
  Home/End keys and a typed value ([accessibility notes](docs/ACCESSIBILITY.md)).

## Screenshots

| | |
| --- | --- |
| ![Spectrogram of the Power Up Rise pickup](docs/screenshots/02-spectrogram.png) | ![Explosion category and the effects page](docs/screenshots/03-preset-browser-effects.png) |
| The spectrogram of an arpeggiated pickup | The preset browser and the effects page |
| ![Master page with loudness target and seamless loop](docs/screenshots/04-master-loop.png) | ![Godot demo playing the Coil Snap laser](docs/screenshots/05-godot-demo-laser.png) |
| Loudness, ceiling and loop settings of an ambience | The Godot demo, rendering with the GDScript runtime |
| ![CLI batch of a folder and a seed range](docs/screenshots/08-cli-batch.png) | ![Parity report: 112 of 112 renders identical](docs/screenshots/09-parity-report.png) |
| A CLI batch and its manifest | The parity test between Godot and TypeScript |

All captures are of the running software; [docs/screenshots/README.md](docs/screenshots/README.md) gives
the command behind each one.

## Install

Requirements: **Node.js 22.18 or newer** (tested with 24.21.0). The web tool needs a current browser
with module workers and Web Audio (tested with Chrome 159). The Godot addon needs **Godot 4.5** (tested
with 4.5.1). No other runtime dependencies: the package has none.

From a release tarball:

```sh
npm install ./ronin-audio-0.2.0.tgz      # or: npm install -g ./ronin-audio-0.2.0.tgz
npx ronin-audio --help
```

The tarball is about 290 kB (540 kB unpacked): the CLI, the library with its type definitions, the
built web tool and the 56 presets. It is not published to the npm registry.

From source:

```sh
git clone <this repository> ronin-audio
cd ronin-audio
npm ci
npm run build          # dist/ (library and CLI) and dist-app/ (web tool)
npm test               # unit, CLI and example tests
```

## Launch the web tool

```sh
npx ronin-audio serve            # the built tool on http://127.0.0.1:47340
npm run dev                      # or, from source, Vite's dev server on the same address
```

Open http://127.0.0.1:47340. The server listens on 127.0.0.1 only; `--port` picks another port.

In the editor: choose a category and a preset on the left, press **Space** to play, turn knobs with the
mouse (drag up or down) or the keyboard, and press **E** to export a WAV. **R** generates a new sound
from the next seed of the category, **M** mutates the current one, **Ctrl+Z** undoes. Save and open
presets as JSON with the buttons above the list, or drop a preset file on the window.

## Command line

```sh
ronin-audio render presets/laser/coil-snap.json -o coil-snap.wav --rate 44100
ronin-audio batch presets -o sfx                          # every preset in a folder, recursively
ronin-audio batch --random explosion --seeds 1-50 -o sfx  # 50 generated explosions (+ their presets)
ronin-audio batch --mutate coil-snap.json --seeds 1-20 --amount 0.2 -o variations
ronin-audio validate my-presets/                          # check files, list every error
ronin-audio measure presets --json                        # length, loudness, peak, DC, render time
```

A batch writes one 16-bit mono WAV per sound and `manifest.json`: for each file the preset (or the
generator seed), the SHA-256 of the preset's canonical JSON, the sample rate, length, loop points, peak,
loudness and the SHA-256 of the WAV. Existing files are never overwritten without `--force`, and the
whole batch is checked for that before anything is written. Exit codes: 0 done, 1 something failed
(listed), 2 usage error.

## Library

```ts
import { parsePresetText, render, encodeWav, generatePreset, mutatePreset } from "ronin-audio";

const parsed = parsePresetText(json);                 // validates; never throws
if (parsed.ok) {
  const { samples, sampleRate, loop } = render(parsed.preset, 48000);   // Float64Array, mono
  const wav = encodeWav(samples, sampleRate, { loop }); // Uint8Array, 16-bit PCM
}
const laser = generatePreset("laser", 42);            // the same preset for seed 42, everywhere
```

The core uses no DOM and no Node APIs, so the same module runs in browsers, workers and Node. See
[examples/](examples/README.md) and the [preset format](docs/PRESET_FORMAT.md).

## Godot

Copy `godot/addons/ronin_audio/` into your project, or unzip the release file
`ronin-audio-godot-addon-0.2.0.zip` in the project folder (it holds `addons/ronin_audio/`). MIT licence,
[its README](godot/addons/ronin_audio/README.md):

```gdscript
var stream := RoninAudio.load_stream("res://sfx/coil-snap.json")   # AudioStreamWAV, or null if invalid
$AudioStreamPlayer.stream = stream
$AudioStreamPlayer.play()
```

GDScript renders about 10 times faster than real time on the test machine (53 s of audio in about 5 s),
so render at load time or on a thread. The demo project in `godot/` does that for all 56 presets:
`godot --path godot`. Exported games were not tested (no export templates on the build machine).

## Configuration

| Where | Setting | Default |
| --- | --- | --- |
| Preset `master` | `normalize` (`loudness`, `peak`, `none`), `target`, `ceiling` | loudness, -18 LUFS, -1 dBFS |
| CLI | `--rate` 8000 to 192000 | 48000 |
| CLI | `--force`, `--quiet`, `--json`, `--port` | off, off, off, 47340 |
| Web tool URL | `?preset=laser/coil-snap`, `?rate=44100`, `?view=spectrogram`, `?page=fx`, `?mute=1` | first laser, 48 kHz, spectrum, voice 1, sound on |
| Environment | `RONIN_AUDIO_DEBUG=1` prints stack traces on CLI errors | off |
| Environment (tests) | `CHROME_PATH` for the browser test; `GODOT` (a Godot 4.5 binary) or `GODOT_ISO` for the Godot tests | the usual Chrome path |

The web tool keeps the current preset in the browser's local storage and restores it on the next visit.

## Platforms

| Part | Tested | Expected to work, not tested |
| --- | --- | --- |
| CLI and library | Windows 11 x64, Node 24.21.0 | Linux and macOS with Node 22.18+ (plain Node APIs; the CI file targets Ubuntu) |
| Web tool | Chrome 159, headless, driven by Playwright | Firefox, Safari, Edge |
| Godot runtime | Godot 4.5.1, Windows, editor binary, headless and windowed | Other desktop and mobile exports, web exports |

System requirements are modest: the CLI peaked at 114 MB of memory for a 56-file batch and at 170 MB for
the largest preset the validator accepts at 192 kHz ([PERFORMANCE.md](docs/PERFORMANCE.md),
[SECURITY.md](SECURITY.md)).

## Known limitations

* Mono only; no stereo or panning.
* Sounds are rendered, then played: there is no real-time synthesis or live parameter changes while a
  sound plays.
* At most 3 voices and 30 seconds per preset.
* The GDScript runtime is about 13 to 23 times slower than the TypeScript renderer. A 4 to 5 s ambience takes
  about half a second to render in Godot.
* Bit-identical parity was measured on Windows x86-64 only. Other platforms should agree (IEEE-754
  doubles, no library math), but that has not been run.
* Loudness for sounds shorter than one 400 ms block is measured over the whole sound, an extension of
  BS.1770 ([DECISIONS](docs/DECISIONS.md)).
* A loop is made from the whole sound. A looping preset with a long attack or release dips in level once
  per loop; give loops attack 0 and release 0 (the bundled ones do, and the format reference says so).
* No import of sfxr, bfxr or ZzFX parameter strings.
* The Godot runtime reads JSON with Godot's parser, which accepts a trailing comma and reads a `\u0000`
  escape as U+FFFD where the CLI refuses both. Check hand-edited presets with `ronin-audio validate`.
* Screen-reader use was not tested; the waveform and spectrum are canvases with text readouts beside them.

## Documentation

[Architecture](ARCHITECTURE.md) · [Preset format](docs/PRESET_FORMAT.md) · [Bundled presets, measured](docs/PRESETS.md) ·
[Decisions](docs/DECISIONS.md) · [Performance](docs/PERFORMANCE.md) · [Accessibility](docs/ACCESSIBILITY.md) ·
[Verification](docs/VERIFICATION.md) · [Security](SECURITY.md) · [Roadmap](ROADMAP.md) · [Changelog](CHANGELOG.md)

## Contributing

Bug reports, presets and pull requests are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md) and the
[code of conduct](CODE_OF_CONDUCT.md). One rule matters more than the others: the TypeScript renderer
and the GDScript port change together, and `npm run parity` must keep every render identical.

## Licence

Apache-2.0 ([LICENSE](LICENSE)) for the core, the CLI, the web tool and the presets. The Godot addon
folder `godot/addons/ronin_audio/` is MIT. Third-party material (the Barlow Semi Condensed font, OFL-1.1)
is listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Ronin Audio claims no rights over the
sounds you render with it.

All presets, generator rules and code are original. sfxr, bfxr, jsfxr, jfxr, ZzFX and ChipTone were
studied from their public descriptions; none of their presets or code was copied.
