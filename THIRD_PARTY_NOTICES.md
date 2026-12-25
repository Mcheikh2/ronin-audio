# Third-party notices

Ronin Audio's own code, presets and documentation are licensed under the Apache License 2.0
([LICENSE](LICENSE)). The Godot addon in `godot/addons/ronin_audio/` is licensed under the MIT licence
([its LICENSE](godot/addons/ronin_audio/LICENSE)).

The licences below were read from each package's own `package.json` and licence file in
`node_modules/`, as installed by `npm ci` from `package-lock.json` on 2026-12-25.

## What each artifact contains

| Artifact | Third-party material inside |
| --- | --- |
| npm package `ronin-audio-0.3.0.tgz` (`dist/`, `dist-app/`, `presets/`) | the Barlow Semi Condensed font files and their `@font-face` rules in `dist-app/` (OFL-1.1). The library, the CLI and the web tool's JavaScript are Ronin Audio's own code: the package has **no runtime dependencies** |
| Godot addon zip (`addons/ronin_audio/`) | none; the folder carries its own `LICENSE` (MIT) and `THIRD_PARTY_NOTICES.md` |
| Source repository | the above, plus the Barlow font files of the Godot demo and the studio's capture helper (both described below) |

## Fonts

### Barlow Semi Condensed

* Copyright 2017 The Barlow Project Authors (https://github.com/jpt/barlow)
* Licence: SIL Open Font License 1.1. The full text is in [LICENSES/OFL-1.1-Barlow.txt](LICENSES/OFL-1.1-Barlow.txt)
  and, for the Godot demo, in [godot/demo/fonts/OFL.txt](godot/demo/fonts/OFL.txt).
* Source: the npm package `@fontsource/barlow-semi-condensed` 6.0.0 (licence field `OFL-1.1`,
  https://fontsource.org/fonts/barlow-semi-condensed).
* Where it is used:
  * The web tool imports the package's CSS for weights 400, 500, 600 and 700. The build copies the
    16 WOFF2 files (4 weights, 4 character subsets) and their `@font-face` rules into `dist-app/assets/`.
  * The Godot demo uses `godot/demo/fonts/barlow-semi-condensed-latin-500-normal.woff2` and
    `-600-normal.woff2`, copied unchanged from the same package.
* The font files are unmodified.

## Studio tooling in the repository (not in any artifact)

### RoninCapture

`godot/addons/ronin_capture/ronin_capture.gd` is the RONIN Labs screenshot helper, copied unchanged from
the studio's shared tools (`tools/godot/ronin_capture.gd`, SHA-256
`3726f572b1d7836ee400f3b3235325e1eec63c5bdcc7ccd051a8014bde23fb7f`). The demo uses it only when started
with `--ronin-shots=<folder>`. It is RONIN Labs code, covered by this repository's licence. Games that
use the addon do not need it.

## Development dependencies (not shipped)

These are used to build and test Ronin Audio. None of their code is in the npm package or the addon zip.

| Package | Version | Licence | Used for |
| --- | --- | --- | --- |
| `@fontsource/barlow-semi-condensed` | 6.0.0 | OFL-1.1 | the font files above |
| `@types/node` | 24.19.5 | MIT | type definitions |
| `playwright-core` | 1.66.1 | Apache-2.0 (with a NOTICE file) | driving Chrome in the browser test, measurements and captures |
| `typescript` | 5.9.3 | Apache-2.0 | type checking and building `dist/` |
| `vite` | 8.4.6 | MIT | building and serving the web tool during development |
| `wavefile` | 11.0.0 | MIT | an independent WAV reader and writer in the WAV tests |

Installed as dependencies of the packages above, on Windows x64:

| Package | Version | Licence |
| --- | --- | --- |
| `@oxc-project/types` | 0.164.0 | MIT |
| `@rolldown/binding-win32-x64-msvc` | 1.6.0 | MIT |
| `@rolldown/pluginutils` | 1.1.2 | MIT |
| `detect-libc` | 2.1.2 | Apache-2.0 |
| `fdir` | 6.5.0 | MIT |
| `lightningcss` | 1.33.0 | MPL-2.0 |
| `lightningcss-win32-x64-msvc` | 1.33.0 | MPL-2.0 |
| `nanoid` | 3.3.20 | MIT |
| `napi-windows-process-start-time` | 0.1.0 | MIT |
| `picocolors` | 1.1.1 | ISC |
| `picomatch` | 4.0.7 | MIT |
| `postcss` | 8.5.35 | MIT |
| `rolldown` | 1.6.0 | MIT |
| `source-map-js` | 1.3.0 | BSD-3-Clause |
| `tinyglobby` | 0.2.17 | MIT |
| `undici-types` | 7.24.6 | MIT |

On other platforms npm installs the matching optional binary instead (listed in `package-lock.json`, not
installed here): the other `@rolldown/binding-*` 1.6.0 packages (MIT), the other `lightningcss-*` 1.33.0
packages (MPL-2.0) and, on macOS, `fsevents` 2.3.3 (MIT).

Vite bundles the web tool's JavaScript with Rolldown and minifies its CSS with Lightning CSS (Vite's
default). The JavaScript in `dist-app/` was checked for code these tools inject. Vite's module-preload
polyfill is turned off (`app/vite.config.ts`), and no bundler runtime helpers were found
(`__export`, `__toESM`, `__commonJS` and the like). The bundle holds only Ronin Audio's code.

## Programs used but not bundled

* **Node.js** 24.21.0 (MIT): runs the CLI, the tests and the scripts.
* **Godot Engine** 4.5.1 (MIT, https://godotengine.org): runs the addon, the demo, the GDScript tests and
  the parity test.
* **Google Chrome** 159: the browser for the browser test, the measurements and the captures, through
  `playwright-core`.

## Algorithms and references

These were implemented from their published descriptions. No code was copied.

* **xoshiro128\*\*** random number generator: David Blackman and Sebastiano Vigna (2018). The reference
  C code is public domain.
* **lowbias32** integer hash, used for seeding: Chris Wellons (public domain).
* **Pink noise**: a three-pole approximation after Paul Kellet's published "economy" pinking filter.
* **PolyBLEP** band-limited saw and square: Välimäki and others' polynomial band-limited step method.
* **State-variable filter**: Andrew Simper's (Cytomic) trapezoidal form of the 2-pole filter.
* **Loudness**: ITU-R BS.1770-4. The analog K-weighting parameters are those that reproduce the
  standard's 48 kHz coefficient table, as used by libebur128 and pyloudnorm.
* **JSON in the Godot runtime** (`rjson.gd`): RFC 8259 as ECMAScript's `JSON.parse` reads it; decimal
  numbers converted with correct rounding after William D. Clinger, "How to Read Floating Point Numbers
  Accurately" (1990): the exact fast path, otherwise exact big-integer arithmetic.
* **UTF-8 decoding in the Godot runtime**: invalid bytes read as U+FFFD as the WHATWG Encoding Standard's
  UTF-8 decoder reads them.
* **sfxr, bfxr, jsfxr, jfxr, ZzFX and ChipTone** were studied from their public descriptions for the
  research behind this project. None of their code, presets or parameter tables is used.

## Text

* `CODE_OF_CONDUCT.md` is the Contributor Covenant 2.1 (https://www.contributor-covenant.org), used under
  CC BY 4.0.
* `LICENSE` contains the text of the Apache License 2.0 (https://www.apache.org/licenses/LICENSE-2.0).
