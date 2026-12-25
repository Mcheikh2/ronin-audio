# Contributing to Ronin Audio

Thank you for helping. Bug reports, new presets, fixes and documentation are all welcome. Please read
the [code of conduct](CODE_OF_CONDUCT.md) first; it applies to issues, pull requests and reviews.

## The one rule

Ronin Audio promises that a preset renders to **the same samples, bit for bit**, in Node, in the browser
and in Godot. Every change has to keep that promise:

* The TypeScript renderer (`src/core/`) and the GDScript port (`godot/addons/ronin_audio/`) change
  together, in the same pull request.
* `npm run parity` must still report every render identical, float64 samples and 16-bit PCM (112 of
  112 with the 56 bundled presets at two sample rates).
* A change that alters the sound of an existing preset changes the pinned digests in
  `tests/unit/determinism.test.ts`. Update them only on purpose, and say in the pull request which
  sounds changed and why.

## Set up

You need Node.js 22.18 or newer. The browser test needs Google Chrome (or set `CHROME_PATH`), and the
GDScript tests and the parity test need Godot 4.5 (set `GODOT` to the binary).

```sh
npm ci
npm run build
npm test
```

Nothing is installed globally and there are no install scripts. The package has no runtime
dependencies; please do not add one without opening an issue first.

## Commands

| Command | What it does |
| --- | --- |
| `npm run typecheck` | TypeScript, strict, no output |
| `npm test` | unit, CLI and example tests (Node's own test runner) |
| `npm run test:ui` | the web tool in headless Chrome: edit, play, export, decode, randomise, open, drop |
| `npm run test:godot` | the GDScript unit tests and the demo scene driven by input events |
| `npm run parity` | every bundled preset in GDScript and TypeScript at 44.1 and 48 kHz, compared bit for bit |
| `npm run build` | `dist/` (library and CLI) and `dist-app/` (web tool) |
| `npm run dev` | the web tool from source on http://127.0.0.1:47340 |
| `npm run measure` | rewrites `docs/PRESETS.md` and `docs/measurements.json` |
| `npm run perf` | rewrites `docs/performance.json` (build first) |
| `npm run gen:docs` | rewrites `docs/PRESET_FORMAT.md` from the schema |

Generated files are checked by `tests/unit/lint.test.ts`. If it fails, run the script it names:

* `node scripts/gen-godot-schema.ts` after changing `src/core/schema.ts`;
* `node scripts/gen-godot-fixtures.ts` after changing `src/core/dmath.ts` or `src/core/prng.ts`;
* `node scripts/sync-godot-presets.ts` after adding or changing a preset;
* `node scripts/gen-preset-doc.ts` after changing the schema or its descriptions.

## Changing the renderer

The render path (`dmath.ts`, `prng.ts`, `render.ts`, `loudness.ts`, `preset.ts`, `schema.ts`,
`generate.ts`) may use only operations whose result IEEE 754 defines exactly, so that every platform
and GDScript agree: `+ - * /`, comparisons, `Math.floor`, `Math.sqrt`, `Math.imul` and integer bit
operations. Sine, exponent and logarithm come from `dmath.ts`. (`analysis.ts` draws the spectrum and
is not part of the render path; it may use `Math.sin`.) `Math.sin`, `Math.exp`, `Math.pow`, `**`, `Math.random` and the like are refused by a test,
as are engine math and engine random numbers in the GDScript runtime. Constants should be exact binary
fractions (GDScript writes them as `float(a) / float(b)`). [ARCHITECTURE.md](ARCHITECTURE.md) and
[docs/DECISIONS.md](docs/DECISIONS.md) explain why.

Before opening the pull request, run `npm test`, `npm run test:godot` and `npm run parity`.

## Adding a preset

1. Make it in the web tool and save it with **Save**, or write it by hand following
   [docs/PRESET_FORMAT.md](docs/PRESET_FORMAT.md).
2. Put it in `presets/<category>/<name>.json`. The name must be unique.
3. Run `node scripts/sync-godot-presets.ts`, then `npm test`. The quality test checks it at both sample
   rates: no clipped samples, no DC offset, silent first and last samples (one-shots), a clean seam
   (loops), and the loudness target unless the peak ceiling stopped it. Adding a file changes the
   "all presets" digest in the determinism test; update it.
4. Run `npm run parity` and `npm run measure`, and commit the updated `docs/PRESETS.md`.

Presets must be your own work. Do not copy presets, parameter strings or sounds from sfxr, bfxr,
jsfxr, jfxr, ZzFX, ChipTone or any other tool; studying how they work is fine.

## Style

* TypeScript that Node can run directly: erasable syntax only (no `enum`, no `namespace`, no parameter
  properties), `.ts` extensions in imports.
* The core imports nothing from Node or the DOM, so it runs everywhere.
* LF line endings (`.gitattributes` enforces this).
* Preset errors are returned as values (`parsePresetText` never throws) with a message that names the
  field. The CLI prints messages, not stack traces (`RONIN_AUDIO_DEBUG=1` shows them).
* Keep the web tool keyboard-accessible: every control needs a role, a label and arrow-key behaviour.
  See [docs/ACCESSIBILITY.md](docs/ACCESSIBILITY.md).

## Pull requests

* One change per pull request, with a test when behaviour changes.
* Add a line to `CHANGELOG.md` under "Unreleased".
* Fill in the pull request template, including which of the test commands you ran.

## Reporting bugs and security problems

Use the issue templates. Include the preset JSON, the sample rate and the command or the steps in the
web tool. Problems that could harm users (for example a file that makes the CLI write outside its
output folder) are described in [SECURITY.md](SECURITY.md).

## Licence of contributions

By contributing you agree that your contribution is licensed under the Apache License 2.0, like the rest
of the project, except changes inside `godot/addons/ronin_audio/`, which are licensed under the MIT
licence of that folder.
