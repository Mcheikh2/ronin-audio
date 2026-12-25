# Architecture

Ronin Audio is one renderer with three front ends. The renderer is written twice, in TypeScript and in
GDScript, and a parity test keeps the two identical to the bit.

```mermaid
flowchart LR
  P[Preset JSON<br/>format v1] --> V[validate + snap<br/>src/core/preset.ts]
  V --> R[render<br/>src/core/render.ts]
  R --> W[16-bit WAV<br/>src/core/wav.ts]
  subgraph TypeScript core, no DOM and no Node APIs
    V
    R
    L[loudness<br/>BS.1770-style] --> R
    M[dmath + prng<br/>exact math] --> R
    W
  end
  R --> APP[Web tool<br/>app/, render in a worker]
  R --> CLI[CLI<br/>src/cli/, render, batch, measure, serve]
  P --> GD[GDScript runtime<br/>godot/addons/ronin_audio/]
  GD --> S[AudioStreamWAV]
  R -. parity test, 112 of 112 identical .- GD
```

## Repository map

| Path | What it holds |
| --- | --- |
| `src/core/schema.ts` | The preset format as one table: every field's type, range, default, label and unit. Validation, defaults, the editor's controls, the GDScript validator and `docs/PRESET_FORMAT.md` all come from it. |
| `src/core/preset.ts` | Validation (`parsePreset`, `parsePresetText`), snapping to the 1/10 000 grid, canonical JSON, path helpers for the editor. |
| `src/core/dmath.ts` | Exact math: constants as binary fractions, polynomial `sin2pi`, `exp2`, `log2`, `tanPi`, curves and the soft clipper. |
| `src/core/prng.ts` | xoshiro128** seeded through a lowbias32 hash; one stream per voice. |
| `src/core/render.ts` | The renderer (below). |
| `src/core/loudness.ts` | K-weighting filters by bilinear transform and gated integrated loudness. |
| `src/core/wav.ts` | WAV encoder (16-bit PCM, `smpl` loop chunk) and a strict decoder. |
| `src/core/analysis.ts` | Measurements (peak, RMS, DC, clicks, clipping), waveform columns, FFT, spectrum, spectrogram. Not in the render path. |
| `src/core/generate.ts` | Seeded generators for the eight categories and `mutatePreset`. |
| `src/cli/` | `main.ts` (argument parsing, commands), `batch.ts` (jobs, manifest), `files.ts` (atomic writes, names), `serve.ts` (static server), `csp.ts`. |
| `app/` | The web tool: `main.ts` (state, layout, keys, files), `controls.ts` (knobs, faders, switches), `views.ts` (scope, spectrum), `render.worker.ts`, `renderer.ts`, `player.ts`. |
| `presets/` | 56 original presets, 7 per category. |
| `godot/addons/ronin_audio/` | The GDScript runtime (MIT). |
| `godot/demo/`, `godot/tests/` | The demo scene; GDScript unit tests, the demo input test and the parity renderer. |
| `scripts/` | Parity, measurements, performance, worst case, and the generators of checked-in files. |
| `tests/` | `unit/`, `cli/` (CLI, server, examples) and `e2e/` (Chrome). |

## The renderer

```mermaid
flowchart LR
  subgraph each of up to 3 voices
    O[oscillator<br/>sine, PolyBLEP square and saw, triangle,<br/>white, pink, brown or metal noise] --> F[state-variable filter<br/>low, high or band pass,<br/>cutoff sweep and envelope]
    F --> E[ADSR + hold<br/>curved stages] --> G[voice level]
    PITCH[slide, vibrato, arpeggio] --> O
  end
  G --> SUM((sum))
  SUM --> D[soft-clip<br/>distortion] --> C[bit crusher] --> DL[feedback delay<br/>skipped for loops]
  DL --> MG[master gain] --> DC[15 Hz DC blocker] --> FD[fades or<br/>loop cross-fade] --> N[normalise to the target<br/>under the peak ceiling]
```

* Every 32 samples (the control block) the renderer computes the pitch (slide, vibrato, arpeggio), the
  pulse width and the filter coefficients. The pitch is ramped linearly across the block; the pulse width
  and filter coefficients are held. The oscillator phase advances every sample.
* Envelope stages have minimum lengths (attack 0.5 ms, decay 1 ms, release 1 ms), and one-shots get a
  1 ms fade-in and a 5 ms smoothstep fade-out with exact zeros at both ends: a preset cannot click.
* Normalisation measures the integrated loudness (or the peak) and computes a gain. For loudness it then
  measures the gated loudness again at that gain and corrects it up to three times, because the -70 LUFS
  absolute gate does not move with the gain; a sound with no block above the gate starts from the mean of
  all its blocks ([D25](docs/DECISIONS.md)). The gain is lowered if the peak would pass the ceiling, and
  is reported as `normGain`.
* Loops skip the delay (an echo tail cannot wrap), and cross-fade their last `crossfade` seconds into the
  start with an equal-power curve; the loop is the whole result.
* Length: the longest voice (start + stages), plus the delay tail for one-shots. The validator refuses
  presets longer than 30 s, which bounds time and memory (SECURITY.md).

## Determinism

The same preset gives the same float64 samples in Node, in Chrome's worker and in Godot. What makes it
hold:

1. **Only exactly rounded operations** in the render path: `+ - * /`, comparisons, `Math.floor`, and
   `sqrt(2)` (a correctly rounded constant in both). `Math.sin`, `Math.exp`, `Math.pow`, `**`,
   `Math.random` and `Math.fround` are banned; a lint test scans the render-path files for them, and a
   second scan checks that the GDScript runtime calls no engine math.
2. **Own transcendental functions** (`dmath.ts` and `rmath.gd`), written as the same sequence of
   operations in both languages. Constants are written as exact binary fractions; GDScript spells them
   `float(a) / float(b)` because its number parser does not round every 17-digit literal the way
   JavaScript does.
3. **Snapping**: every number in a preset is snapped to a grid of 1/10 000 on load, in both runtimes,
   so the same text yields the same doubles even where the two JSON parsers would disagree by one ulp.
4. **Explicit PRNG streams**: xoshiro128** in 32-bit arithmetic, seeded per voice from the preset seed.
   GDScript emulates the 32-bit wrap with masks on 64-bit integers.
5. **Checks**: golden SHA-256 digests of all renders at both rates (`tests/unit/determinism.test.ts`),
   bit-exact fixtures of the math and PRNG for the GDScript tests, the browser test that compares an
   exported WAV with the Node render, and the parity test over every preset (`npm run parity`).

## Web tool

```mermaid
sequenceDiagram
  participant UI as main thread (main.ts)
  participant W as worker (render.worker.ts)
  participant A as Web Audio (player.ts)
  UI->>W: preset + sample rate (latest request wins)
  W->>W: render, measure, spectrum, spectrogram
  W-->>UI: samples (transferred, not copied) + stats
  UI->>UI: draw scope and analyser, update readouts
  UI->>A: play the finished buffer
  UI->>UI: Export WAV = encodeWav(samples) in the page
```

* Each edit goes through `parsePreset`, so the editor can never hold an invalid preset. Edits within
  700 ms merge into one undo step.
* The renderer client keeps one request in flight and drops stale ones, so dragging a knob never queues
  work.
* Web Audio is used only to play the finished buffer; it never renders. The exported WAV is encoded from
  the same samples the scope shows.
* The page carries a strict Content-Security-Policy (no inline script or style, same-origin only); the
  built `index.html` has it as a meta tag and `ronin-audio serve` sends it as a header too.
* The session (current preset, rate, category) lives in `localStorage` and is validated like a file when
  read back.

## CLI

`main.ts` parses arguments strictly (unknown or misplaced options are usage errors, exit 2) and calls one
command. A batch first builds its job list (from a folder, a seed range or mutations), refuses to start if
any target exists and `--force` is not given, then renders each job, writes the WAV through a temporary
file and a rename, writes generated presets next to their WAVs, and finally the manifest. File names are
slugs of the category and preset name (or seed); clashes get `-2`, `-3`. Symlinks are skipped, folders
are read to a depth of 8, and a batch holds at most 10 000 sounds.

`serve` is a small static file server for `dist-app/` on 127.0.0.1 (details in SECURITY.md).

## Godot runtime

`ronin_audio.gd` (`class_name RoninAudio`) is the public API; `rpreset.gd`, `rrender.gd`, `rmath.gd`,
`rprng.gd` and `rloudness.gd` mirror the TypeScript modules line by line. `preset_schema.gd` is generated
from `schema.ts`. All functions are static and keep no shared mutable state (the only static variables are
tables built once at load), so renders may run on worker threads; the demo renders on one `Thread`.

`rjson.gd` has no TypeScript twin: it is a strict JSON reader that reads what `JSON.parse` reads (same
grammar, correctly rounded numbers), because Godot's `JSON` class is more lenient and rounds some numbers
differently. `RPreset.parse_bytes` decodes file bytes as Node does. `scripts/validator-parity.ts` and
`godot/tests/validator_parity.gd` give the same 3 084 files to both validators and compare the decisions,
the normalised presets bit for bit, and the fields the errors name (D27 in `docs/DECISIONS.md`).

## Generated, checked-in files

| File | Generator | Checked by |
| --- | --- | --- |
| `godot/addons/ronin_audio/preset_schema.gd` | `scripts/gen-godot-schema.ts` | `tests/unit/lint.test.ts` |
| `godot/tests/fixtures/core.json` | `scripts/gen-godot-fixtures.ts` | `tests/unit/lint.test.ts` |
| `godot/demo/presets/` (copy of `presets/`) | `scripts/sync-godot-presets.ts` | `tests/unit/lint.test.ts` |
| `docs/PRESET_FORMAT.md` | `scripts/gen-preset-doc.ts` | `tests/unit/lint.test.ts` |
| `docs/PRESETS.md`, `docs/measurements.json` | `scripts/measure-presets.ts` | not checked (contains times) |
| `docs/parity-report.json` | `scripts/parity.ts` | not checked (contains times) |
| `docs/performance.json`, `docs/worst-case.json` | `scripts/perf.ts`, `scripts/worst-case.ts` | not checked (contains times) |

## Formats

* **Preset v1**: [docs/PRESET_FORMAT.md](docs/PRESET_FORMAT.md). Newer versions are refused with a
  message, never guessed at.
* **Batch manifest v1**: `format: "ronin-audio-batch"`, `formatVersion: 1`, the tool version, sample
  rate, source (folder, random or mutate), one item per file and the list of failures.
* **WAV**: RIFF, `fmt ` PCM 16-bit mono, `data`, and for loops a `smpl` chunk with one forward loop.
  The chunk stores the loop's last sample (inclusive), as the format defines; the library API and
  Godot's `AudioStreamWAV.loop_end` use an exclusive end.
