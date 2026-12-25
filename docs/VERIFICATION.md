# Verification

The builder's record of Ronin Audio 0.1.0: what was run, what it showed, which defects the checks found,
and what was not checked. No independent review had been made when it was written.

> The independent review of 0.1.0 (2026-12-25) is recorded in [VERIFICATION.md](../VERIFICATION.md) in the
> project root. It reproduced this record's results and fixed four defects in 0.2.0.

Everything below ran on 2026-12-25 on one machine: Windows 11 Pro 10.0.26300 (x64), AMD Ryzen 9 7900X,
63 GB of RAM, Node 24.21.0 with npm 11.6.2, git 2.46.2.windows.1, Google Chrome 159.0.8154.113 driven by
playwright-core 1.66.1, and Godot 4.5.1-stable (official, standard editor binary). Godot always ran
through the studio's `tools/godot-iso.sh` (`$GODOT_ISO`), which keeps Godot's settings and `user://` data
in a `.godot-home/` folder of the working directory. The scripts find Godot through `GODOT_ISO` or
`GODOT`; outside the studio, set `GODOT` to a Godot 4.5 binary.

## Summary

| Check | Command | Result |
| --- | --- | --- |
| Types | `npm run typecheck` | exit 0 |
| Unit and CLI tests | `npm test` | **84 passed, 0 failed** |
| Browser test (the built web tool in Chrome) | `npm run test:ui` | **9 passed, 0 failed** |
| GDScript runtime tests | `npm run test:godot` (import, then `tests/run_tests.gd`) | **283 passed, 0 failed** (checks in 22 test functions) |
| Godot demo, driven by input | the same command (`tests/demo_test.gd`) | **17 passed, 0 failed** |
| Parity, TypeScript against GDScript | `npm run parity` | **112 of 112** renders identical as float64 samples and as 16-bit PCM (56 presets at 44.1 and 48 kHz) |
| All of the above, logged | `npm run test:all` | ALL PASSED on commit `6562903`, saved in [`tests/last-run.txt`](../tests/last-run.txt) and captured in screenshot 10 |
| The release source zip, unpacked outside git | `npm ci`, `npm run build`, `npm run test:all` | ALL PASSED, the same counts |
| Release files | `bash scripts/release.sh <out>` | built twice, byte-identical; each installed or started (below) |

Later commits than `6562903` changed no source or test: only the test runner's header for folders that
are not a git checkout (`5354e70`, exercised by the source-zip run below) and records.

## What the suites cover

| Suite | What it exercises |
| --- | --- |
| `tests/unit/synth.test.ts` | oscillator pitch for sine, triangle, saw and square; square duty; PolyBLEP aliasing against naive waves; noise colours, metal noise, noise depending on the seed only; ADSR stage timing, curves, zero-length stages; slide, vibrato and arpeggio; filter pass and stop bands; filters finite at full resonance with extreme sweeps; distortion, crusher and delay |
| `tests/unit/dmath.test.ts` | the own sine, cosine, tan, exp2 and log2 within stated error bounds; decibel conversions, rounding to samples, snapping to the 1/10000 grid, curves and soft clipping |
| `tests/unit/wav.test.ts` | rounding and clamping to 16 bits; exact header bytes at 44.1 and 48 kHz; the `smpl` loop chunk; encode and decode round trip; files exchanged with an independent decoder (wavefile); hostile, broken and NaN files refused; random corruption never throwing anything but `WavError` |
| `tests/unit/determinism.test.ts` | repeated renders identical; pinned SHA-256 digests of the bundled presets at 44.1 and 48 kHz; generators and mutations: same seed, same result, always valid |
| `tests/unit/quality.test.ts` | on every bundled preset at both rates: no clipped samples, no DC offset, silent first and last samples, loudness on target or the peak at the ceiling, even level across loop seams; also generated ambience loops, seeds 1 to 12 |
| `tests/unit/preset.test.ts` | defaults, snapping, refusals that name the field, all errors at once, `__proto__` keys, the size limit, bad JSON and Infinity, escaped control and bidi characters, canonical JSON |
| `tests/unit/prng.test.ts`, `loudness.test.ts` | hash32 and xoshiro128** against BigInt references, uniformity; BS.1770-4 K-weighting coefficients, a 997 Hz sine at -3.01 LUFS, both gates, sounds shorter than one block |
| `tests/unit/lint.test.ts` | no platform math, `Math.random` or `**` in the render path; no Node or DOM imports in the core; no engine math or engine random numbers in the GDScript render path; generated files (GDScript schema, Godot fixtures, the demo's preset copy, the format reference) up to date |
| `tests/unit/contrast.test.ts` | WCAG contrast of every text colour against every background in `app/src/style.css` and `godot/demo/demo.gd` |
| `tests/cli/*.test.ts` | help and usage errors; batch from a folder with manifest and exact samples; repeated batches byte-identical; no overwrite without `--force`; seeded random and mutation batches; invalid presets reported while the rest render; preset names unable to steer files out of the folder; `measure`; folder depth and size limits; the server's headers, methods, Host check, path containment and refusals; the two example scripts and the example presets |
| `tests/e2e/ui.test.ts` | the built web tool in Chrome: load and measure; a knob changed with the keyboard re-renders; play starts and stops; the exported WAV equals the Node render bit for bit at 48 and 44.1 kHz; seeded randomise equals the CLI generator; opening and dropping preset files; a hostile file shown as plain text; a damaged saved session ignored; no console errors and no CSP violations |
| `godot/tests/run_tests.gd` | the GDScript math, loudness, PRNG and hash against fixtures from the TypeScript core; preset parsing and refusals; streams, loop points, bad sample rates, file errors; render hygiene |
| `godot/tests/demo_test.gd` | the demo scene driven by its key and mouse handlers |

## Tests seen to fail

A test that never failed proves little, so the newest checks were run against the code before the fix:

| Check | Put back | Result |
| --- | --- | --- |
| `contrast.test.ts` | the old palette (`--cream-3: #918b73`, placeholders in cream-4, demo text in `CREAM_4`) | 2 of 3 tests failed; passed again with the fix |
| Seam evenness in `quality.test.ts` | the old ambience presets with attack and release ramps | failed (Cave Air: -21.6 dB in the crossfade against -18.0 dB for the rest of the loop) |
| Generated ambience loops | the old generator | failed |
| `demo_test.gd` | the demo's handler for the S key replaced | 15 passed, 2 failed |
| JSON error line in `run_tests.gd` | `json.get_error_line()` without `+ 1` | 282 passed, 1 failed ("line 2" for an error on the third line) |

The golden digests in `determinism.test.ts` failed when the ambience presets changed (`f1f1ea1`), as
they must when samples change, and were updated in the same commit.

## A newcomer's path

1. **Fresh clone** of `6390f7c` into a git-ignored scratch folder: `npm ci` (22 packages, 2.4 s),
   `npm run build`, `node dist/cli/main.js --version` printed `0.1.0`, and `npm run test:all` passed
   everything in 45 s (84, 9, 282 + 17, parity 112 of 112). Afterwards `git status` listed only the two
   files the run rewrites (`tests/last-run.txt`, `docs/parity-report.json`): the build and the Godot
   import leave no stray tracked or untracked files.
2. **The release source zip** of `5354e70`, unpacked into an empty folder with `GIT_CEILING_DIRECTORIES`
   set so that git could not find any repository: `npm ci` (22 packages, 2 s), `npm run build`,
   `--version` 0.1.0, and `npm run test:all` ALL PASSED in 44 s: 84 passed, 9 passed, 283 + 17 passed,
   parity 112 of 112 (TypeScript 0.75 s, GDScript 9.2 s). Its log header read
   `commit: none (not a git checkout)`.

## Release files

`bash scripts/release.sh <out-dir>` clones the repository at one commit into `scratch/`, runs `npm ci` and
`npm pack` (which builds through `prepack`), archives the addon and the source with `git archive`, copies
the licences and writes `SHA256SUMS.txt`. The files and the exact commit are recorded in
`builds/ronin-audio/BUILD.txt`.

* **Reproducible.** Two builds of the same commit gave six byte-identical files. The npm tarball was
  byte-identical from `fcafb71` to the final commit (the SHA-1 that `npm pack` printed at `fcafb71`,
  `45ef19b2…`, matches every later build), because no packaged file changed:
  SHA-256 `b2ed9d4ac256c429432725987497bec3757fe7097d62f2a415ed2daef830b971` (293 765 bytes, 115 files).
  The addon zip has been identical since `6562903`:
  `16eefa78d6d0bdeed59cb790134a398edc38329bdaf9cff881d73bd6cf254dd1` (17 entries). The source zip changes
  with every commit; its checksum is in `SHA256SUMS.txt`.
* **`sha256sum -c SHA256SUMS.txt`**: all six files OK.
* **npm tarball**, installed into an empty npm project with `npm install <path>/ronin-audio-0.1.0.tgz`
  (1 package, no dependencies):
  * `npx ronin-audio --version`: `0.1.0`; `validate` on the packaged presets: 56 valid, 0 invalid;
    `render` of Coil Snap at 44.1 kHz: 0.261 s, -18.0 LUFS, peak -4.1 dBFS; `batch --random laser --seeds
    1-3`: three WAVs, their presets and `manifest.json`.
  * A script importing `ronin-audio` as a library rendered four presets (Coil Snap, Power Up Rise, Debris
    Rumble, Ocean Swell), encoded and decoded each WAV, printed the SHA-256 of each 16-bit render, and saw
    `{` refused with a message instead of an exception.
  * `serve --port 47345`: `/` answered 200 with the page, the 99 497-byte script 200; `/../package.json`
    and `/%2e%2e/%2e%2e/package.json` 400; a foreign `Host` header 421; `POST` 405; the
    Content-Security-Policy header present. `netstat` showed the socket listening on `127.0.0.1:47345`
    only. The server was then stopped by its process id.
* **Addon zip**, unzipped into an empty Godot project (a `project.godot` with a name, features 4.5 and
  `import/use_multiple_threads=false`), with the four presets copied from the npm tarball and a 32-line
  `SceneTree` script: `--import` exited 0 with no error or warning lines; the script rendered the four
  presets with `RoninAudio.render`, loaded each with `RoninAudio.load_stream` (Ocean Swell as a forward
  loop 0 to 220 610), refused `{` with "line 1: Expected '}'", and printed `ADDON CHECK OK`, exit 0. **The
  SHA-256 of all four 16-bit renders equalled the npm package's**:

  | Preset | Samples at 44.1 kHz | SHA-256 of the 16-bit PCM, Node and Godot |
  | --- | --- | --- |
  | `laser/coil-snap` | 11 510 | `4f537d896185acd43c766fc9c675f73fc5f079fd5928f2deaedfb545b3e2b347` |
  | `pickup/power-up-rise` | 19 051 | `358985fdd5fe17a06326c292611e30a145a77c531aaf733bfe24037345aea080` |
  | `explosion/debris-rumble` | 134 505 | `208752dbda43abc7d580c32b33d56264a20cb989de5adec2c7fbd4efb43973b0` |
  | `ambience/ocean-swell` | 220 610 | `478180653f66e28e12758920a9f7ef2f032515367c3a1b6fd2a421515bbcc133` |

* **Source zip**: the newcomer run above.

No executable was built: Godot export templates are not installed on this machine, so no export was
attempted. The web tool ships inside the npm package and runs with `ronin-audio serve`.

## Defects the checks found, all fixed

| Found by | Defect | Fix |
| --- | --- | --- |
| Looking at the Godot loop capture, then measuring | Loops whose attack and release equalled the crossfade dipped 3.6 dB (Cave Air) to 11.4 dB (Space Station) once per loop | presets and generator use no ramps on loops; a seam test on every loop (`f1f1ea1`, [DECISIONS D11](DECISIONS.md)) |
| Godot's exit report | 2 `AudioStreamWAV` and 2 playbacks leaked when the demo quit right after stopping sounds | wait 0.2 s after stopping before quitting (`b785dfe`) |
| Computing contrast instead of judging it | the third text colour was 3.7:1 on a hovered button, placeholders 2.9:1, demo hints 2.5:1 | new colour, contrast test (`b785dfe`, [ACCESSIBILITY.md](ACCESSIBILITY.md)) |
| Counting CR bytes in the release zips | Git for Windows wrote CRLF into every text file of the addon zip (a subfolder archive does not see the root `.gitattributes`) | `-c core.autocrlf=false` in the release script (`ffd735d`) |
| The addon check's error message | the GDScript runtime reported JSON errors one line too early (Godot counts lines from 0) | `+ 1` and a GDScript check (`6562903`) |
| The source-zip run | its log said "commit: unknown plus uncommitted changes" outside git | the runner now says "none (not a git checkout)" (`5354e70`) |

## Screenshots

All ten PNGs in [`screenshots/`](screenshots/) were opened and looked at after their final capture; each
is a real capture made by the command listed in [`screenshots/README.md`](screenshots/README.md): four
browser captures of the built web tool (`shot-web`), three windowed captures of the Godot demo
(`RoninCapture`) and three terminal captures (`termshot`) of a batch, the parity run and the test log.
The rejected captures and why are listed in the same README.

## Performance

Measured, with the method next to each number, in [PERFORMANCE.md](PERFORMANCE.md) (data in
`performance.json`, `measurements.json`, `parity-report.json` and `worst-case.json`). Headlines: the
TypeScript renderer made all 56 presets (53.1 s of audio) in 205 ms, 259 times real time; the GDScript
runtime made both rates (106.2 s of audio) in 9.1 s, about 12 times real time; the largest preset the
validator accepts took 0.72 s at 192 kHz in Node and 5.9 s at 48 kHz in GDScript. Figures on a shared
machine carry noise: the Godot demo's render of the 56 presets took 4.2 to 5.8 s over nine runs.

## Not checked

* **No person listened to the sounds** during these checks. Quality is measured (peak, DC, clicks,
  loudness, seam level, aliasing), not judged by ear.
* **Other systems.** Everything ran on Windows 11 x64. Linux and macOS, and bit-identical parity on them,
  were not run. The CI workflow in `.github/workflows/ci.yml` was written but never run (no remote).
* **Godot exports** (desktop, mobile, web): no export templates, so no exported game was tested.
* **Browsers other than Chrome**, screen readers, browser zoom and reflow, forced colours: not tested
  ([ACCESSIBILITY.md](ACCESSIBILITY.md)).
* **Memory of the GDScript runtime** was not measured; Node's was.
* **Publishing**: the npm package was installed from the local tarball only; it is not on the registry.
* **Fuzzing**: the parsers were given the hostile and random inputs the tests list, and no longer
  fuzzing campaign was run.

The scratch folders used for these checks (clones, unpacked release files, the empty npm and Godot
projects, their scripts) were deleted afterwards; the numbers from them are recorded here.
