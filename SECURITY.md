# Security

## What Ronin Audio trusts and what it does not

Ronin Audio reads files that other people make: preset JSON files (shared, downloaded, dropped on the
web tool), whole folders of them, and, through the library API, WAV files. It writes WAV and JSON files,
and it can run a small web server for its own editor on the local machine. It has no network features
beyond that server, no telemetry, no accounts, and no runtime dependencies. A preset is pure data: there
is no expression language, no script and no file reference in the format, so a preset cannot run code
or name a file.

The boundaries below are the ones this project defends. Each lists the test that exercises it.

| Boundary | Threat | Defence | Tested by |
| --- | --- | --- | --- |
| Preset text, every runtime | Malformed JSON, wrong types, huge or non-finite numbers, unknown keys | Strict validation against one schema; every error reported, nothing guessed; numbers range-checked and snapped | `tests/unit/preset.test.ts` (26 invalid cases, all-errors-at-once, Infinity, bad JSON); `godot/tests/run_tests.gd` (refusals) |
| Preset text, JavaScript | Prototype pollution through `__proto__` or `constructor` keys | Unknown keys are errors; objects are rebuilt from the schema, never merged | `tests/unit/preset.test.ts` ("__proto__ and constructor keys are refused and never touch Object.prototype") |
| Preset size and cost | A preset that takes very long or very much memory to render | 64 KiB of JSON at most; 3 voices; 16 arpeggio steps; 30 s of sound including delay echoes; sample rate 8 000 to 192 000 Hz | `tests/unit/preset.test.ts` (size limit), GDScript `test_length_limit`; the worst case is measured below |
| Preset names in a terminal | Escape sequences or bidirectional overrides in names and messages | Control and bidi characters are refused in names; every name or path printed by the CLI goes through `safeText`, which escapes them | `tests/unit/preset.test.ts` ("safeText escapes control and bidi characters"); `tests/cli/cli.test.ts` (no ESC byte reaches stderr) |
| Preset names as file names | Path traversal or device names (`../../x`, `a/b:c`, `CON`) through exported file names | File names are slugs (`[a-z0-9-]`, at most 48 characters) of category and name, made unique per batch | `tests/cli/cli.test.ts` ("preset names cannot steer files out of the output folder") |
| CLI batch input folders | Endless or huge trees, symbolic links to elsewhere, oversized files | Folders read 8 levels deep at most; at most 10 000 preset files; symbolic links skipped; files over 64 KiB refused before they are read | `tests/cli/cli.test.ts` (depth and size; a directory junction inside the folder is skipped, added by the review: a junction needs no administrator rights); the 10 000-file limit and symbolic links to files are **not tested** |
| CLI batch output | Overwriting a user's files; half-written files after a crash | Every target is checked before anything is written; existing files need `--force`; each file is written to a temporary name and renamed; an output path that is a file is refused | `tests/cli/cli.test.ts` (overwrite guard, no temporary files left, file-as-folder) |
| WAV decoder (`decodeWav`) | Truncated or lying chunk sizes, absurd formats, NaN or infinite float samples | Every chunk size is checked against the buffer; formats limited to PCM 8/16/24/32 and float 32/64, 1 to 8 channels; non-finite samples refused; inputs over 512 MiB refused; only `WavError` is ever thrown | `tests/unit/wav.test.ts` (hand-made hostile files, NaN and Infinity, 3 000 random corruptions) |
| `ronin-audio serve` | Access from other machines, DNS rebinding, path traversal, content sniffing, framing | Binds 127.0.0.1 only (no option to change it); GET and HEAD only; the `Host` header must be `127.0.0.1:<port>` or `localhost:<port>`; paths with `..`, `.`, `:`, backslashes, NUL or bad encoding are refused; folders and symbolic links to files are not served, and a file is served only if its real path is inside the folder (0.1.0 served files through a directory junction inside the folder; fixed after the review); URLs over 2 048 bytes refused; CSP, `nosniff`, `no-referrer`, `same-origin` opener policy, `frame-ancestors 'none'` | `tests/cli/serve.test.ts` (headers, 405, 421, 13 traversal paths, folder 404, 414, a directory junction leading outside gives 404); symbolic links to files **not tested** |
| Web tool, opened or dropped files | Script injection through preset names or keys; oversized files | Files over 64 KiB refused before reading; validation errors and names shown with `textContent`; Content-Security-Policy forbids inline and foreign scripts | `tests/e2e/ui.test.ts` (a preset with an `<img onerror>` name and a `<b>` key is shown as text and refused; a 70 KiB file is refused; dropped files; zero CSP violations) |
| Web tool, saved session | A damaged or planted `localStorage` entry | The saved preset is validated like a file; other saved values are checked against fixed lists; on any doubt the tool starts clean | `tests/e2e/ui.test.ts` ("a damaged or hostile saved session is ignored") |
| Godot runtime | The same preset threats; very large files; JSON that one runtime accepts and the other refuses | The same validator (generated from the same schema) behind its own strict JSON reader (`rjson.gd`, since 0.3.0: the grammar of `JSON.parse`, correctly rounded numbers, nesting cut at 64 levels); files decoded as Node decodes them; `load_preset` and `load_stream` refuse files over 64 KiB; `render` refuses sample rates outside 8 000 to 192 000 | `godot/tests/run_tests.gd` (invalid presets, strict grammar, 1 025 numbers against `JSON.parse`, byte decoding, newer version, unsafe text, length limit, bad sample rate, `load_preset` and `load_stream` errors); `npm run parity:validator` (3 084 files, the same decision in both runtimes) |

## Worst case of one preset

`scripts/worst-case.ts` builds the most expensive preset the validator accepts (3 voices of 30 s with
band-pass sweeps at full resonance, slides, vibrato, 16-step looping arpeggios, distortion and the bit
crusher) and renders it in a fresh process each time. Measured on 2026-12-25 on a Ryzen 9 7900X
([docs/worst-case.json](docs/worst-case.json)):

| Runtime | Sample rate | Render time | Peak memory of the process |
| --- | --- | --- | --- |
| Node 24.21.0 | 44 100 Hz | 0.22 s | 102 MB |
| Node 24.21.0 | 48 000 Hz | 0.23 s | 105 MB |
| Node 24.21.0 | 96 000 Hz | 0.41 s | 126 MB |
| Node 24.21.0 | 192 000 Hz | 0.72 s | 170 MB |
| GDScript, Godot 4.5.1 | 48 000 Hz | 5.9 s (4.2 s in an earlier run) | not measured |

83 MB of each Node figure is Node itself running the script with the core loaded (the same measure with
no render, also in the JSON file). A 56-file batch of the built CLI peaks at 114 MB. A batch may hold
10 000 such presets: at 192 kHz that is about two hours of CPU and 115 GB of WAV files (11.5 MB each). Ronin Audio does
not check free disk space; the person who starts a batch decides its size.

## Not defended

* **A preset can sound unpleasant.** Within the limits a preset can be harsh or loud; the level is still
  held under the ceiling (-1 dBFS by default, sample peak).
* **`serve` is not for networks.** It has no TLS and no authentication, and binds only to 127.0.0.1.
  Do not put it behind a proxy that exposes it.
* **`load_preset(path)` and `load_stream(path)` in Godot open the path they are given.** The game decides which paths it passes;
  the runtime does not sandbox them.
* **Development dependencies** (Vite, Rolldown, TypeScript, Playwright, wavefile and their dependencies)
  run on contributors' machines. They are pinned to exact versions in `package-lock.json` and their
  licences are listed in THIRD_PARTY_NOTICES.md; they were not otherwise audited.
* **Inter-sample peaks.** The ceiling limits sample peaks; a resampler or a lossy encoder may produce
  peaks slightly above it.

## Reporting a problem

Please report security problems to the project maintainers through the issue tracker. If the details
would put users at risk before a fix exists, open an issue that only says you have a security report,
and a maintainer will arrange a private channel. Use the hosting platform's private vulnerability
reporting instead if the repository has it enabled.

Supported versions: 0.1.x, the only release so far.
