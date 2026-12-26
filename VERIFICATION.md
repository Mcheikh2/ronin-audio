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

## Wave 3 improvements (2026-12-26)

The wave-3 hygiene pass (agent H2b: Godot, audio, TypeScript and release engineering) on the same
Windows 11 machine, shared with other agents' builds, so times vary between runs. Starting point: 0.2.0 at
e37bbd0, clean tree. Every number below comes from a command run in this pass; the commands ran from the
project folder with `source tools/env.sh` of the workspace, and with TMP, TEMP and TMPDIR pointed at the
git-ignored `scratch/tmp/`.

### Changes and why

1. **Validator parity between the Godot runtime and the TypeScript core** (the first open issue of
   section 10). Before changing anything, a new test, `scripts/validator-parity.ts` with
   `godot/tests/validator_parity.gd` (`npm run parity:validator`, now a step of `npm run test:all`), gives
   the same 3 084 preset files to both validators: the bundled presets, the same presets in other layouts
   and number spellings, JSON at and past the edges of the grammar, every schema field at and past its
   limits, invalid UTF-8 (16 hand-picked and 1 500 seeded random byte sequences), the size limits,
   numbers crafted on both sides of the 1/10 000 snapping grid, 200 long random numbers and 600 seeded
   random edits of the bundled presets. It compares the decision, the normalised preset field by field
   with every number as its IEEE-754 bits, and the fields the errors name. Against the 0.2.0 addon it
   found **133 differences**, far more than the two documented: Godot's parser treats any control
   character as white space, accepts `01`, `1.` and `-.5`, lets raw tabs into text, reads
   1e-999999999999 as infinity and -5e-324 as -0, and rounds some long numbers to the neighbouring double,
   so 9 of 21 crafted numbers snapped to another grid value than in TypeScript (a different sound);
   `FileAccess.get_as_text()` drops a second byte order mark, stops at a NUL byte and reads the bytes F5
   to FD as the start of a long UTF-8 sequence (65 of the 1 500 random byte sequences). The fix is a
   strict JSON reader for the addon, `addons/ronin_audio/rjson.gd` (the grammar of `JSON.parse`, numbers
   converted with correct rounding: Clinger's exact fast path, otherwise exact big-integer arithmetic,
   round half to even), and `RPreset.parse_bytes()` with `RoninAudio.load_preset()`, which decode file
   bytes as Node does. Three inputs a Godot string cannot hold (`\u0000`, a lone surrogate, nesting past
   64 levels) are refused as invalid JSON in Godot and for their content in TypeScript: the same
   decision, tagged in the corpus (12 files). Decision D27.
2. **`safeText()` counts characters** (TypeScript): the parity test found that the two validators named an
   unknown key of 30 emoji differently (TypeScript cut it at 40 UTF-16 units, GDScript at 40 characters).
3. **Web tool, the two cosmetic issues** of section 10: the preset list now shows the length the Length
   readout shows after the render, at the chosen sample rate, and the DC offset and normalisation gain
   readouts never show "-0.00". The list had shown the sum of the envelope times, without the renderer's
   minimum envelope times or the delay echoes: off by 1 ms for most presets, and by 120 ms for Shield
   Block (130 ms listed, 250 ms rendered at 44.1 kHz).
4. **The 10 000-file limit of folder input** (an untested item of section 10) now has a CLI test. The
   behaviour was already right; nothing in the code changed.
5. **Licence files inside the addon folder**: `addons/ronin_audio/` holds `LICENSE` (MIT, as before) and
   now `THIRD_PARTY_NOTICES.md` (no third-party material; the algorithms and references the code
   follows), so both are inside the addon zip.
6. **Version 0.3.0** (D-026). Godot now refuses some files 0.2.0 accepted and reads a few numbers
   differently, which the changelog counts as breaking. Every bundled preset renders the same samples:
   parity 112 of 112.

### Tests that failed before the change and pass after

| Test | Before (0.2.0 code) | After (0.3.0) |
| --- | --- | --- |
| `node scripts/validator-parity.ts --godot-project=scratch/addon-0.2.0` (the 0.2.0 addon extracted with `git archive e37bbd0 godot/project.godot godot/addons \| tar -x -C scratch/addon-0.2.0 --strip-components=1`, the test script copied in), against `node scripts/validator-parity.ts` | exit 1: 133 of 3 084 files differ; decisions agree 3 037/3 084; accepted presets identical 2 004/2 078; content refusals naming the same fields 418/419 (screenshot `wave3-validator-parity-0.2.0.png`) | exit 0: all agree; 3 084/3 084; 2 079/2 079; 434/434 (screenshot `wave3-validator-parity.png`) |
| GDScript `test_preset_json_is_read_as_javascript_reads_it` (13 checks through the public `parse_preset_text`), run against the 0.2.0 addon from a scratch copy | 12 of 13 failed (trailing commas, `0440`, `440.`, `-.5`, vertical tab, form feed and a raw tab accepted, `\u0000` accepted, 1e-999999999999 read as infinity, -5e-324 accepted, the midpoint number snapped to 440 instead of 440.0001) | 13 of 13 pass |
| `tests/unit/preset.test.ts` "safeText shortens by characters..." | failed: 20 emoji and "..." | passes |
| `tests/unit/format.test.ts` and the browser test "the preset list shows the length the Length readout shows" | the 0.2.0 list differed from the readout for 8 of the 49 bundled one-shots at 44.1 kHz and 18 at 48 kHz (computed by the unit test); `review-web-hit.png` shows Body Blow listed at 180 ms beside a 181 ms readout | equal for all 49 at both rates; the browser reads 181 ms in the list and in the readout (`wave3-web-length-readout.png`) |

New tests of new code (they could not run before it existed): `test_json_numbers_match_javascript` (1 025
number texts with the doubles V8's `JSON.parse` gives, from `scripts/gen-godot-fixtures.ts`: exact
midpoints between doubles, decimals just above and below them, subnormals, overflow, 600 random
decimals), `test_json_grammar_is_strict` (16 texts accepted, 52 refused, the error's line and column),
`test_file_bytes_are_decoded_as_node_decodes_them` and `test_load_preset`. All pass.

### Measurements

Reading time in Godot, `godot/tests/parse_bench.gd` (headless Godot 4.5.1; each set read five times, the
median printed; three runs of the script at 0df5899, the range given). "Godot JSON" is the reader of
0.2.0, "rjson.gd" the reader of 0.3.0; "+ check" adds the validation both use.

| Texts | Godot JSON (0.2.0) | rjson.gd (0.3.0) | Godot JSON + check | rjson + check |
| --- | --- | --- | --- | --- |
| the 56 demo presets, one read each | 1.1 ms | 11.0 to 12.7 ms | 10.6 to 12.9 ms | 26.0 to 26.3 ms |
| 64 KiB: a preset and 65 000 spaces | 0.1 ms | 5.5 to 6.0 ms | 0.2 to 0.3 ms | 6.3 to 6.5 ms |
| 64 KiB: 32 466 one-digit numbers | 1.7 to 2.1 ms | 112 to 126 ms | 2.0 to 2.2 ms | 119 to 142 ms |
| 64 KiB: 3 246 numbers of 17 digits | 0.2 to 0.3 ms | 111 to 115 ms | 0.3 ms | 94 to 117 ms |
| 64 KiB: 81 numbers of 800 digits | under 0.1 ms | 99 to 193 ms | 0.1 to 0.2 ms | 103 to 198 ms |
| 64 KiB: a name of 65 000 letters | 0.8 to 1.2 ms | 5.2 to 10.6 ms | 1.1 to 1.4 ms | 5.5 to 9.7 ms |

So reading and checking a bundled preset costs about 0.47 ms instead of about 0.2 ms, and the slowest
64 KiB file measured about 0.2 s instead of about 2 ms. The Godot demo rendered the whole library of 56
presets at 44.1 kHz in 4.35 s headless at 0.2.0 (section 4), about 78 ms a preset, so loading stays
dominated by rendering. A first version of the number conversion, which
divided bit by bit, took 385 ms on the 17-digit file; estimating the quotient in floating point and
correcting it exactly brought that to about 0.1 s, with the same test results.

Test counts: `npm run test:all` at 1246cf5 (0.2.0) counted 89 unit and CLI tests, 10 browser checks, 290
GDScript checks and 17 demo checks (406); at 07c2c19 (0.3.0) 94, 11, 389 and 17 (511), plus parity 112 of
112 and the new validator parity, 3 084 of 3 084.

### Commands run and their results

| Command | Result |
| --- | --- |
| `node scripts/validator-parity.ts --godot-project=scratch/addon-0.2.0` (before) | exit 1, 133 of 3 084 differ |
| `node scripts/validator-parity.ts` (after) | exit 0, "validator parity: all agree" |
| `node scripts/gen-godot-fixtures.ts` | wrote `godot/tests/fixtures/core.json` with the 1 025 JSON numbers; `tests/unit/lint.test.ts` checks it is current |
| `bash "$GODOT_ISO" --headless --path . --import` (in `godot/`) | exit 0; wrote the `.uid` files of the three new scripts |
| `bash "$GODOT_ISO" --headless --path . -s res://tests/parse_bench.gd`, three times | exit 0 each; the table above |
| `bash "$RONIN_ROOT/tools/mem-guard.sh" 3`, then `npm run build` | 19 266 MB available; build exit 0 |
| `npm run test:all` at 0df5899 | exit 0: typecheck ok; 94, 11, 389 and 17 passed, 0 failed; parity 112/112; validator parity 3 084/3 084 |
| `npm run test:all` at 07c2c19 | exit 0, "RESULT: ALL PASSED", the same counts |
| `npm run build`, then `npm run test:all` at 047be9b, the commit that adds this section and changes no code (`tests/last-run.txt`) | build exit 0; test exit 0, "RESULT: ALL PASSED": typecheck ok; 94, 11, 389 and 17 passed, 0 failed; parity 112/112; validator parity 3 084/3 084, 2 079/2 079 |
| `node dist/cli/main.js serve --port 47346`, then `shot-web` | the capture `wave3-web-length-readout.png`; the server stopped by its process id |
| `fs.symlinkSync(target, link, "file")` in Node, to test symbolic links to files | EPERM: Windows makes file symbolic links only with administrator rights or Developer Mode; not tested |

A first full run failed twice and was fixed before the runs above: the lint test that keeps engine math
out of the addon flagged `pow()` in the reader's quotient estimate (replaced by exact scaling with powers
of two), and the new browser check left the preset it clicked playing, which broke the next check (it now
runs last and stops playback).

### Release files

Rebuilt from the commit that adds this section with `bash scripts/release.sh ../../builds/ronin-audio`;
the 0.2.0 files were deleted. `builds/ronin-audio/BUILD.txt` gives the commit, the checksums, the exact
commands and the checks on the files (the npm tarball installed into an empty project in a scratch
folder, the addon zip imported into an empty Godot project through godot-iso, with `LICENSE` and
`THIRD_PARTY_NOTICES.md` inside `addons/ronin_audio/`).

### Still open

| Severity | Issue |
| --- | --- |
| low | Tested on Windows 11 x64 only; Linux, macOS, parity there, other browsers and screen readers are untested; the CI workflow never ran (needs a CI remote). Godot export templates are now installed in the workspace (D-024), but no export of the demo was made in this pass. |
| low | No person has listened to the sounds; quality is measured only. |
| low | Symbolic links to files in `serve` and in batch input are untested: Windows refuses to make one without administrator rights or Developer Mode (EPERM). Directory junctions are tested. |
| low | Very short random presets can keep a DC offset above the 0.003 the bundled presets meet (4.4e-3 for a 67 ms sound at 8 kHz). Not changed: a fix changes renders and needs its own version and decision. |
| low | Reading a preset in Godot is slower than with Godot's parser: about 0.47 ms instead of 0.2 ms per bundled preset, read and checked, and up to about 0.2 s for the slowest 64 KiB file measured (table above). |
| low | Three inputs are refused at different stages (Godot: invalid JSON; TypeScript: invalid content): a `\u0000` escape, a lone surrogate, nesting past 64 levels. The decision is the same; the messages differ. |

### Second pass (2026-12-26): a fresh check of 0.3.0, one flaky test, 0.3.1

A second wave-3 agent (continuing the hygiene pass for both addons) found the work above committed and
the 0.3.0 release files built from ac83cdf, checked them, and ran everything again from a fresh clone
before relying on it. Same machine, shared with other agents' builds; TMP, TEMP and TMPDIR pointed at
the git-ignored `scratch/`.

**What it found.** The 0.3.0 files in `builds/ronin-audio/` matched their `SHA256SUMS.txt` (all six OK).
In a fresh clone of ac83cdf (`git clone` into `scratch/w3b/clone`, then `npm ci`, `npm run build`, both
exit 0), `npm run test:all` exited 1: everything passed except one demo check, "5 fires the explosion pad
while the hit still plays" (demo: 16 passed, 1 failed). Run alone three more times,
`godot/tests/demo_test.gd` passed 17 of 17 each time: a flaky test, not a defect of the demo. The check
pressed 1 (Body Blow, 181 ms), waited one frame, pressed 5 and waited another frame before asking whether
two players were playing; a headless frame on a busy machine can outlast the hit.

**The fix (test only, D28).** The test presses 1 and 5 with no frame between them, keeps a reference to
the player the hit went to and checks that this player still plays when the explosion starts. Godot
handles a key pushed with `Viewport.push_input()` before the call returns, so nothing in the check waits
for a frame any more. The demo itself did not change.

**Failing before, passing after.** A failure that depends on the machine's load cannot be produced on
demand, so the load was simulated: scratch copies of the old and the new test add a node whose
`_process()` sleeps 300 ms (`OS.delay_msec(300)`) while the two pads are pressed, so every frame then
lasts longer than the hit.

| Run (in the scratch clone, `bash "$GODOT_ISO" --headless --path . -s <test>`) | Result |
| --- | --- |
| old test, every frame slowed by 300 ms | exit 1: 15 passed, 2 failed ("1 fires the hit pad on a pad player" and "5 fires the explosion pad while the hit still plays") |
| new test, every frame slowed by 300 ms | exit 0: 17 passed, 0 failed |
| new test, normal frames, three runs | exit 0 each: 17 passed, 0 failed |

**Version 0.3.1** (D-026: each rebuild gets a new version). Only the test and the version strings changed
(`package.json`, `package-lock.json`, `VERSION` in `src/core/index.ts` and in
`addons/ronin_audio/ronin_audio.gd`, the file names in README and THIRD_PARTY_NOTICES); every preset
renders the same samples (parity 112 of 112, below).

**Commands run and their results.**

| Command | Result |
| --- | --- |
| `sha256sum -c SHA256SUMS.txt` in `builds/ronin-audio/` (0.3.0) | all six OK |
| fresh clone of ac83cdf: `npm ci`, `npm run build`, `npm run test:all` | exit 0, exit 0, exit 1: typecheck ok; 94 and 11 passed; GDScript 389 passed; demo 16 passed, 1 failed (above); parity 112/112; validator parity 3 084/3 084, 2 079/2 079 |
| `bash "$GODOT_ISO" --headless --path . -s res://tests/demo_test.gd` in the clone's `godot/`, three times | exit 0 each, 17 passed |
| `bash "$RONIN_ROOT/tools/mem-guard.sh" 3` | 20 170 MB available, go |
| `npm run build`, then `npm run test:all` at 92444d0 (the fix and 0.3.1; `tests/last-run.txt`) | build exit 0; test exit 0, "RESULT: ALL PASSED": typecheck ok (3.6 s); 94 unit and CLI tests passed (70.6 s); 11 browser checks passed (6.8 s); 389 GDScript checks and 17 demo checks passed (32.0 s); parity float64 and PCM 112/112 (27.3 s); validator parity 3 084/3 084, 2 079/2 079, 434/434 (55.0 s) |

The run also rewrote `docs/parity-report.json`: the same 112 identical renders; its times (1.7 s for
TypeScript and 17.3 s for Godot, against 0.75 s and 9.5 s in the run of 2026-12-25) were measured while
other agents built on the same machine, and are not a change of the code.

**Release files.** Rebuilt as 0.3.1 from the commit that adds this section with
`bash scripts/release.sh ../../builds/ronin-audio`; the 0.3.0 files were deleted. The checks of the new
files (checksums, the npm tarball installed into an empty project, the addon zip imported into an empty
Godot project through godot-iso with `LICENSE` and `THIRD_PARTY_NOTICES.md` inside `addons/ronin_audio/`,
the source zip's own test run) are in `builds/ronin-audio/BUILD.txt`.

**Still open:** the six low issues in the table above, unchanged. No new issue.
