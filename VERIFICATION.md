# Independent verification of Ronin Audio

Review of Ronin Audio 0.1.0 (T06) by the verify agent of wave 2, acting as software QA engineer, audio
reviewer and performance reviewer, on 2026-12-25. The builder's own record is
[docs/VERIFICATION.md](docs/VERIFICATION.md); this file is the reviewer's. Every number below comes from a
command that was run for this review; anything not run is said to be not run.

**Verdict: verified with issues.** The build, the 393 tests and the headline claim (the GDScript runtime
renders bit for bit what the TypeScript renderer renders) were reproduced from a fresh clone, and parity
held on 666 further renders the builder never tried (708 after the fixes). The review found four defects
and fixed them in 0.2.0: loudness normalisation landed up to 2.4 dB off target for presets with quiet
tails (medium), `ronin-audio serve` served files through a directory junction inside its folder (low),
the two validators disagreed on byte order marks and lone surrogates (low), and four buttons had their
key hints in their accessible names (low). What remains open is low: a documented JSON leniency of the
Godot runtime, untested platforms, and no listening test.

## Environment

Windows 11 Pro 10.0.26300 x64, Node v24.21.0, npm 11.6.2, git 2.46.2.windows.1, Google Chrome
159.0.8154.113 (headless, driven by playwright-core 1.66.1), Godot 4.5.1-stable (official) run only
through `tools/godot-iso.sh`. The machine was shared with other agents' builds during the review, so
timings vary from run to run. `tools/mem-guard.sh 3` was run before every heavy step and always reported
more than 23 GB available.

## 1. Reading

README.md, ronin.project.json, STATUS.md, ARCHITECTURE.md, docs/screenshots/README.md,
docs/VERIFICATION.md, SECURITY.md, THIRD_PARTY_NOTICES.md, docs/DECISIONS.md, the source of
`src/core`, `src/cli`, `app/src`, the GDScript addon, the tests and scripts, and the git log up to
8f6c392 ("Records for 0.1.0").

## 2. Reproduction from a fresh clone (0.1.0, 8f6c392)

In `scratch/review/clone` (git-ignored, deleted afterwards), following the README:

| Command | Result |
| --- | --- |
| `git clone <project folder> scratch/review/clone` | 8f6c392 checked out |
| `npm ci` | 22 packages, about 2 s, exit 0 |
| `npm run build` | exit 0: tsc, then Vite (page script 99.49 kB, 23.42 kB gzipped; worker 10.82 kB) |
| `node dist/cli/main.js --version` | `0.1.0` |
| `npm run test:all` | exit 0 in 38.3 s: typecheck ok; 84 unit and CLI tests passed, 0 failed; 9 browser checks passed; 283 GDScript checks and 17 demo checks passed; parity float64 112/112 and 16-bit PCM 112/112 (TypeScript 0.69 s, GDScript 8.7 s) |

The claimed 393 passing checks (84 + 9 + 283 + 17) were reproduced exactly. Afterwards `git status` in
the clone showed only `docs/parity-report.json` and `tests/last-run.txt` rewritten, as the builder notes.

## 3. Exercising the features

All scripts named here were written for the review in `scratch/review/` and deleted at the end, except
the corpus generator, which was cleaned up and committed as `scripts/parity-corpus.ts`.

**Renderer fuzz** (0.1.0): 1 500 presets drawn uniformly from the schema ranges (log-uniform for log
fields, times shortened to at most 6 s), one each at 8, 22.05, 44.1, 48 or 96 kHz. No exception, no
non-finite sample, no clipped sample, no peak above the ceiling; every one-shot starts and ends on
exactly 0; every length equals `renderLength`; every WAV round-trips through `decodeWav` with its loop
points. Slowest render 39.1 ms; largest |DC| 4.4e-3 (a 67 ms sound at 8 kHz). **30 loudness-normalised
renders were off target and not at the ceiling**, for example -33.04 LUFS for a -31.65 target and
-37.92 for -37.02.

**Generator and mutation sweep** (0.1.0): 8 categories x 150 seeds, and the 56 bundled presets mutated
at amounts 0.15, 0.5 and 1 with 8 seeds each: 2 544 renders. 0 clipped, 0 one-shots with a non-silent
end, largest |DC| 3.2e-3. **3 renders off target**, the worst 2.39 dB too loud: Electric Field mutated
at amount 1 with seed 7 measured -15.61 LUFS against -18.

**Cause.** The sound measured -0.012 LUFS before normalisation and got a gain of -17.99 dB, which is
right if the same 400 ms blocks pass the gates afterwards; but the absolute gate is fixed at -70 LUFS,
so blocks of the quiet tail fell below it after the gain and the measure rose to -15.61. The same
happens the other way for quiet presets: a sine with voice and master gain at -30 dB measured -19.31
LUFS after normalisation, and with both at -48 dB nothing passed the gate at all, so it was not
normalised and stayed at -96 dBFS. Every bundled preset was within 1e-12 dB of its target, which is why
the builder's quality test (0.05 dB tolerance, bundled presets only) passed.

**Loops**: 1 547 random looping presets at 44.1 kHz: the jump at the loop seam was never larger than the
largest sample-to-sample step inside the loop (worst ratio 0.998).

**Parity beyond the bundled presets** (0.1.0): a corpus of 111 presets the parity test never saw
(generator seeds 1001 to 1004, bundled presets mutated at amount 1, 40 random presets, 20 hand-made
extremes such as resonance 1 with 8-octave sweeps, 2-bit crushing, a 0.9-feedback delay, seeds 0 and
2^32-1), through a copy of `scripts/parity.ts` pointed at that folder: 222 of 222 renders identical at
44.1 and 48 kHz (float64 and PCM, loop points and mix rate correct), and 444 of 444 at 8, 22.05, 96 and
192 kHz. After the fixes the corpus (118 presets, with 7 that exercise the loudness correction) gave
**708 of 708** at all six rates; capture `docs/screenshots/review-parity-corpus.png`.

**CLI error paths** (built CLI of 0.1.0): no arguments prints help, exit 2; `render` without a file,
exit 2; a missing file, "cannot read: ENOENT", exit 1; `--rate 7999`, `44100.5` and `0x100`, exit 2; an
unknown option, exit 2; `--seeds 5-1`, `1-10001`, `4294967296` and `1,,2`, exit 2; an unknown category,
exit 2; `--amount 0` and `NaN`, exit 2; `serve --port 99999` and `0`, exit 2; failing batches created no
output folder. `render con.json` wrote an ordinary `con.wav` (Windows 11 does not treat it as a device).
**A preset saved with a UTF-8 byte order mark was refused** ("not valid JSON (Unexpected token ...)").

**Links**: creating file symbolic links needs administrator rights here, but a directory junction does
not. `batch` and `validate` skipped a junction inside an input folder, as SECURITY.md says. **`serve`
followed one**: with a junction `dist-app/linked` pointing outside, `GET /linked/secret.txt` returned
200 and the file outside (`/linked` itself gave 404). Low severity: it needs write access to the served
folder, and the server listens on 127.0.0.1 only.

**Web tool walk-through** (0.1.0 build, `serve` on port 47342, headless Chrome 159, 25 scripted
checks, all passed): 89 tab stops, each with an accessible name and a visible focus ring; a mouse drag
on the frequency knob (1 800 to 11 842.798 Hz); typing "1.5k" sets 1 500 Hz; arpeggio "0 4 7 99" is
marked `aria-invalid`, "0 4 7 12" is applied; the name `../../evil\name: CON` saves as
`evil-name-con.json`; generated ambience seed 31 equals the Node generator's preset; its loop exported
at 44.1 kHz (184 995 samples) and 48 kHz (201 355) differs from the Node render in 0 samples, with the
same `smpl` loop points; the Seamless loop switch, toggle, undo and redo; adding and removing a voice;
Space plays and Escape stops; ArrowDown in the preset list loads Heavy Blaster; 0 CSP violations, 0
console errors or warnings. **The tab walk showed the names "PlaySPACE", "Export WAVE", "MutateM" and
"Generate LaserR"**: the key hints drawn on the buttons were part of their accessible names.

**Release files of 0.1.0**: `sha256sum -c SHA256SUMS.txt` in `builds/ronin-audio`, all six OK. The
tarball (115 entries) installed into an empty npm project with `npm install <tgz>` (1 package):
`npx ronin-audio --version` 0.1.0, `validate` on the packaged presets 56 valid, `batch --random
explosion --seeds 1-3` wrote 3 WAVs, 3 presets and `manifest.json`. The addon zip unzipped into an empty
Godot project (no CR bytes in its `.gd` files): `--import` exit 0; a probe script showed `render` with a
bad rate returns `{}`, `load_stream` returns null for a missing file, a folder and a file over 64 KiB,
and a valid preset loads at mix rate 48 000.

**Validators side by side**: 55 hostile preset files through the TypeScript validator and the GDScript
runtime's: 51 same decisions, **4 different**: a byte order mark (TypeScript refused, Godot accepted), a
lone surrogate `\ud800` in a name (TypeScript accepted, Godot's JSON parser refused), a `\u0000` escape
(TypeScript refused, Godot accepted it as U+FFFD) and a trailing comma (TypeScript refused, Godot
accepted). Both refused arrays nested too deep and out-of-range numbers, both took the last of duplicate
keys, both accepted 65 536 bytes and refused 65 537.

**Licences**: the licences in each dependency's package metadata match THIRD_PARTY_NOTICES.md (no GPL or
AGPL; lightningcss MPL-2.0, development only). The Godot demo's fonts are byte-identical to the
@fontsource files, and `ronin_capture.gd` to the studio's copy; the OFL texts are identical.

## 4. Performance, claimed and measured

| Measure | Builder (0.1.0) | Review |
| --- | --- | --- |
| `npm run measure`: 56 presets at 48 kHz, 53.1 s of audio | 205 ms, 259 x real time | 0.1.0 clone: 228 ms, 233 x; 0.2.0: 182 ms, 292 x; clipped 0, largest DC 1.8e-3, 13 ceiling-limited in both |
| `npm run perf`: CLI start-up, built / source | 68 / 103 ms | 86 / 125 ms (0.1.0 clone) |
| `npm run perf`: batch of 56 presets | 503 ms, 114 MB | 733 ms, 114 MB (0.1.0 clone) |
| `npm run perf`: web first render, Coil Snap (navigation / worker) | 97 / 4.4 ms | 135 / 6.4 ms (0.1.0 clone) |
| `npm run perf`: web first render, Ocean Swell | 139 / 38.8 ms | 184 / 48.9 ms (0.1.0 clone) |
| `npm run perf`: dist-app size | 324 KiB, 228 KiB gzipped | the same |
| `node scripts/worst-case.ts --godot`: Node 48 kHz; 192 kHz | 0.23 s; 0.72 s, 170 MB | 191 ms; 669 ms, 171 MB (0.2.0) |
| the same, GDScript at 48 kHz | 5.9 s | 3.8 s (0.2.0) |
| Godot demo, whole library at 44.1 kHz | 4.2 to 5.8 s | 0.1.0 clone, headless: 4.29 s; 0.2.0: 4.35 s headless, 5.07 s windowed |

The review's figures are of the same order; the slower ones were taken while other agents were
building. The runs that rewrite builder files (`measure`, `worst-case`) were made in the clone or
restored afterwards, so `docs/` keeps the builder's record.

## 5. Screenshots

| File | Real | Note |
| --- | --- | --- |
| `01-editor-laser.png` | yes | matches its caption (261 ms, -18.0 LUFS) |
| `02-spectrogram.png` | yes | matches |
| `03-preset-browser-effects.png` | yes | matches |
| `04-master-loop.png` | yes | the picture is right; the manifest caption said the crossfade is marked on the waveform, but only the loop's start and end are (zoomed to check); caption corrected. Both loop switches show "on" |
| `05-godot-demo-laser.png` | yes | matches |
| `06-godot-demo-pad.png` | yes | matches |
| `07-godot-demo-loop.png` | yes | matches |
| `08-cli-batch.png` | yes | real termshot, matches |
| `09-parity-report.png` | yes | real termshot, 112 of 112; still true for 0.2.0 (bundled renders unchanged) |
| `10-test-run.png` | yes | the builder's run of 0.1.0; caption now says so |
| `review-parity-corpus.png` | yes | new: 708 of 708 on the review corpus at six rates |
| `review-test-run.png` | yes | new: the review's `npm run test:all` of 0.2.0 |
| `review-web-hit.png` | yes | new: the 0.2.0 web tool, Body Blow, -18.0 LUFS |
| `review-godot-ambience-loop.png` | yes | new: the windowed Godot demo with the 0.2.0 runtime, Rain on Glass looping |

Commands for the new captures are in [docs/screenshots/README.md](docs/screenshots/README.md). Cosmetic
notes from the captures: the DC readout can show "-0.00", and the preset list rounds lengths to 10 ms
("180 ms") where the readout shows 181 ms.

## 6. Code, architecture, security, design

* **Architecture**: a dependency-free core (`src/core`, no Node or DOM imports, enforced by a test), the
  CLI and the web tool on top, and a GDScript port that mirrors the core function by function, with its
  schema and test fixtures generated from the TypeScript. A lint test forbids platform math in the
  render path of both runtimes. This structure is what makes the parity claim hold, and it held on every
  render tried.
* **Security**: strict validation with all errors reported, prototype-pollution test, size and length
  limits that bound cost (measured worst case above), a hostile-input WAV decoder test, a loopback-only
  server with Host check and CSP. The one hole found (the junction) is fixed.
* **Design**: the web tool and the Godot demo share one bench-instrument look (charcoal panels, cream
  graticule, one yellow trace, Barlow Semi Condensed bundled under the OFL), with contrast of 4.5:1 or
  more checked by a test. No gradients, glow or stock illustration; it reads as a designed instrument.
* **Open-source files**: LICENSE (Apache-2.0), the addon's MIT LICENSE, THIRD_PARTY_NOTICES.md,
  LICENSES/ (OFL), README, CHANGELOG, CONTRIBUTING, CODE_OF_CONDUCT, SECURITY, ROADMAP, issue and pull
  request templates, a CI workflow (never run).

## 7. Defects found and fixed

| Severity | Defect | Fix (commit) | Evidence |
| --- | --- | --- | --- |
| medium | Loudness normalisation used one gain computed at the sound's own level; the fixed -70 LUFS gate let quiet blocks join or leave the measure, so renders landed up to 2.4 dB off target, and a sound wholly below the gate was not normalised | 67de8cb: the gated loudness is measured again at the new gain and corrected up to three times (the K-weighted blocks are only rescaled); a sound with no block above the gate starts from the mean of its blocks; same in GDScript | new TypeScript test fails on 0.1.0 (-19.314 LUFS) and passes; GDScript `test_loudness_correction` checks the gain bit for bit against the TypeScript one; off-target renders: fuzz 30 to 0, sweep 3 to 0, review corpus 68 to 0 (apart from 4 renders that are digital silence); worst remaining error 8.9e-13 dB; bundled presets render the same bits (pinned digests unchanged); parity 708 of 708 |
| low | `serve` checked only the last path component, so a directory junction inside its folder served files from outside | 865806e: every file is resolved with `realpath` and must lie inside the real root | new test: 404 through a junction (200 before the fix); a second new test shows `batch` and `validate` skip a junction |
| low | The validators disagreed: a byte order mark was refused by TypeScript and accepted by Godot; a lone surrogate the other way round | d52b14f: both drop a leading mark; TypeScript refuses lone surrogates | new tests in both runtimes |
| low | Key hints in accessible names ("PlaySPACE") | 718003e: the hints are `aria-hidden`; `aria-keyshortcuts` stays | new browser test checks the four names |

Also committed: `scripts/parity.ts --presets <folder>` and `scripts/parity-corpus.ts` (4d03ea8), so the
corpus check can be repeated; the version moved to 0.2.0 (1246cf5) because the loudness fix changes the
samples of presets that missed their target, a breaking change by the changelog's own rule. Decisions
D25 and D26 in docs/DECISIONS.md explain the fixes.

## 8. Final test run (0.2.0, 1246cf5)

`npm run build`, then `npm run test:all`: exit 0 in 38.9 s. Typecheck ok; 89 unit and CLI tests passed,
0 failed; 10 browser checks passed; 290 GDScript checks and 17 demo checks passed; parity float64
112/112 and 16-bit PCM 112/112 (106.2 s of audio: TypeScript 0.61 s, GDScript 8.6 s). 406 passing checks
in all; log in `tests/last-run.txt`, capture `docs/screenshots/review-test-run.png`. The parity run
rewrote `docs/parity-report.json` with the same results and new timings; the builder's file was kept.
The windowed Godot capture tour also ran on 0.2.0 (exit 0, three frames, all 56 presets rendered).

## 9. Release files (0.2.0)

The 0.1.0 tarball and zips in `builds/ronin-audio/` were deleted and the release rebuilt with the
project's own script, run from the repository folder: `bash scripts/release.sh ../../builds/ronin-audio`
(exit 0). Checks on the build from 86f1a69:

| Check | Result |
| --- | --- |
| `sha256sum -c SHA256SUMS.txt` | all six OK |
| `ronin-audio-0.2.0.tgz` (296 604 bytes, 115 files) installed into an empty npm project with `npm install <tgz>` | 1 package; `npx ronin-audio --version` 0.2.0; `validate` on the packaged presets: 56 valid, 0 invalid |
| the installed package renders a preset saved with a byte order mark, and the sine with voice and master gain at -30 dB that 0.1.0 left at -19.31 LUFS | 0.355 s, -18.0 LUFS, peak -10.1 dBFS; 0.610 s, -18.0 LUFS, peak -7.8 dBFS |
| the installed package's `serve --port 47345`, with a directory junction inside its web folder pointing outside it | `/` 200, `/linked/secret.txt` 404, `/linked` 404, `/../package.json` 400, a foreign Host 421; stopped by its process id, junction removed |
| `ronin-audio-godot-addon-0.2.0.zip` (17 entries) unzipped into an empty Godot 4.5 project | no CR bytes; `--import` exit 0 with no error lines; a 31-line check script printed `VERSION` 0.2.0, accepted a byte order mark and ended "CHECK OK" |
| SHA-256 of the 16-bit PCM of five renders at 44.1 kHz, Godot addon against the npm package | the same for Coil Snap, Power-Up Rise, Debris Rumble, Ocean Swell and the quiet sine (-18.00 LUFS in Godot); the four bundled ones also equal the hashes in the builder's 0.1.0 BUILD.txt, as expected when bundled renders do not change |
| `ronin-audio-0.2.0-source.zip` (256 files, the same as `git ls-files`; the zip comment is the commit id) unzipped where no git repository was visible | `npm ci` 22 packages; `npm run build` exit 0; `--version` 0.2.0; `npm run test:all` exit 0, "RESULT: ALL PASSED": typecheck ok, 89, 10, 290 and 17 passed, parity 112/112 (TypeScript 0.51 s, GDScript 7.7 s) |

The release files were built again from the commit that adds this section, so that the source zip holds
it; `builds/ronin-audio/BUILD.txt` gives that commit, the checksums and the checks repeated on those
files. Every server the review started was stopped by its process id, every Godot run ended by itself,
and `scratch/` was deleted.

## 10. Open issues

| Severity | Issue |
| --- | --- |
| low | The Godot runtime accepts a trailing comma and a `\u0000` escape (read as U+FFFD) that the TypeScript validator refuses. Documented in the format reference, README and D26; not fixed (it needs an own JSON reader in GDScript). |
| low | Tested on Windows 11 x64 only; Linux, macOS, parity there, Godot exports, other browsers and screen readers are untested; the CI workflow never ran. |
| low | No person has listened to the sounds; quality is measured only. The reviewer did not listen either. |
| low | Symbolic links to files (in `serve` and batch input) and the 10 000-file batch limit are untested. |
| low | Very short random presets can keep a DC offset above the 0.003 the bundled presets meet (4.4e-3 for a 67 ms sound at 8 kHz). |
| low | Cosmetic: the DC readout can show "-0.00"; the preset list and the readout round lengths differently. |
