# Changelog

All notable changes to Ronin Audio are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html). For a sound library, a change that makes an
existing preset render different samples counts as a breaking change.

## Unreleased

Nothing yet.

## 0.3.1 - 2026-12-26

A second wave-3 pass (see "Wave 3 improvements" in `VERIFICATION.md`). No change to the library, the CLI,
the web tool or the Godot runtime apart from the version strings: every preset renders the same samples.

### Fixed

- **A flaky check in the Godot demo test.** "5 fires the explosion pad while the hit still plays" pressed
  1, waited a frame, pressed 5 and then checked that the 181 ms hit still played. On a busy machine one
  frame outlasted the hit, and the check failed in one full run of four. The test now presses 1 and 5
  with no frame between them (the viewport handles a pushed key before returning) and checks the hit's
  own player. With every frame slowed by 300 ms the old check fails and the new one passes.

## 0.3.0 - 2026-12-26

Wave-3 hygiene pass (see "Wave 3 improvements" in `VERIFICATION.md`). Not published to any registry; the
release files were rebuilt locally.

### Changed

- **The Godot runtime reads preset JSON as the TypeScript validator does.** It used Godot's `JSON` class,
  which accepts trailing commas, numbers such as `01`, `1.` and `-.5`, control characters as white space
  and raw tabs and line breaks inside text, reads a `\u0000` escape as U+FFFD, reads 1e-999999999999 as
  infinity and the subnormal numbers as 0, and rounds some long numbers to the neighbouring double. The
  addon now has its own strict reader (`addons/ronin_audio/rjson.gd`): the grammar of `JSON.parse` and
  correctly rounded numbers. **Breaking** for presets that relied on Godot's leniency (they are now
  refused) and for numbers Godot's parser rounded differently (they can now snap to another 1/10 000 grid
  value and render different samples). Every bundled preset renders the same samples as in 0.2.0.
- **Preset files are decoded in Godot as Node decodes them** (`RoninAudio.load_preset()`, used by
  `load_stream()`): invalid UTF-8 reads as U+FFFD exactly as the WHATWG decoder reads it, only one byte
  order mark is dropped, and a NUL byte is refused instead of ending the text.
- JSON errors from the Godot runtime give a line and a column: `preset: not valid JSON (line 3, column 8:
  expected ':' after a key, found character '"')`.
- `safeText()` (TypeScript) shortens long text by characters, as the Godot runtime does, never inside a
  surrogate pair; an unknown key with emoji is now named the same way by both validators.

### Added

- `RoninAudio.load_preset(path)`: read and validate a preset file without rendering it.
- `npm run parity:validator` (`scripts/validator-parity.ts`, `godot/tests/validator_parity.gd`): 3 084
  preset files read by both validators, compared decision by decision, field by field and bit by bit.
  `npm run test:all` runs it. 0.2.0's addon differed on 133 of them; 0.3.0 on none.
- GDScript tests of the reader: 1 025 numbers against `JSON.parse`, the grammar, byte decoding and
  `load_preset()`; `godot/tests/parse_bench.gd` measures reading time.
- `THIRD_PARTY_NOTICES.md` inside the addon folder (and so inside the addon zip).
- A test of the 10 000-file limit of folder input in the CLI.

### Fixed

- **Web tool**: the preset list shows the length the Length readout shows after the render, at the
  chosen sample rate. It showed the sum of the envelope times, without the renderer's minimum envelope
  times or the delay echoes: 8 of the 49 bundled one-shots at 44.1 kHz and 18 at 48 kHz were listed with
  another length, most by 1 ms (Body Blow 180 ms for 181 ms), Shield Block by 120 ms (130 ms listed,
  250 ms rendered). The DC offset and normalisation gain readouts no longer show "-0.00" or "-0.0" for
  values that round to zero.

## 0.2.0 - 2026-12-25

Fixes from the independent review of 0.1.0 (see `VERIFICATION.md` in the project root). Not published
to any registry; the release files were rebuilt locally from the review's last commit.

### Fixed

- **Loudness normalisation lands on its target.** 0.1.0 computed one gain at the sound's own level; the
  -70 LUFS absolute gate does not move with the gain, so presets with quiet tails landed up to 2.4 dB off
  target, and a sound entirely below the gate was not normalised at all. The gain is now measured again
  and corrected, in TypeScript and GDScript alike. Every bundled preset renders the same samples as in
  0.1.0; presets that missed the target render differently (a breaking change by the rule above).
- **`ronin-audio serve` stays inside its folder.** It checked only the last part of a path, so a
  directory junction or symbolic link inside the served folder could serve files from outside it. A
  file is now served only if its real path is inside the folder.
- **A byte order mark no longer breaks a preset file.** The CLI and the library refused a preset saved
  with a UTF-8 byte order mark (Godot accepted it); both runtimes now drop the mark before parsing.
- **A lone UTF-16 surrogate in a name is refused** by the TypeScript validator, as Godot's JSON parser
  already did, so a preset valid in one runtime is valid in the other.
- **Buttons with a shortcut are named by their label.** The key hint drawn on Play, Export WAV, Mutate
  and Generate was part of their accessible name ("PlaySPACE"); it is now hidden from assistive
  technology, and the shortcut stays in `aria-keyshortcuts`.

### Added

- `node scripts/parity.ts --presets <folder>` runs the parity test on any folder of presets, and
  `node scripts/parity-corpus.ts` writes a corpus of 118 presets the bundled set does not cover
  (generated, mutated, random, hand-made extremes, and presets that exercise the loudness correction).

## 0.1.0 - 2026-12-25

The first release. Not published to any registry: the tarball and the Godot addon zip were built
locally (see `docs/VERIFICATION.md`).

### Added

- **Deterministic synthesis core** (`src/core/`), with no dependencies and no Node or DOM APIs:
  - its own sine, exp2 and log2 built from exactly rounded operations;
  - the xoshiro128** generator with one stream per voice;
  - up to 3 voices with sine, triangle, band-limited saw, band-limited square with duty, and white,
    pink, brown and metallic noise;
  - an ADSR envelope with hold and curves;
  - pitch slide, vibrato and an arpeggio of up to 16 steps;
  - a resonant low-pass, high-pass and band-pass filter with a cutoff sweep;
  - distortion, a bit and rate crusher and a delay;
  - a DC blocker, click-free fades or an equal-power loop crossfade, with a test that loops keep an
    even level across the seam;
  - loudness normalisation (BS.1770-style, -18 LUFS by default) under a sample-peak ceiling.
- **Preset format v1**: versioned JSON, strict validation that reports every error with its field,
  canonical JSON and a SHA-256 preset hash. Reference: `docs/PRESET_FORMAT.md`.
- **56 original presets**, 7 in each category: hit, jump, pickup, laser, explosion, UI click, footstep
  and ambience.
- **Seeded generators** for the 8 categories, and seeded **mutation** of any preset.
- **WAV encoder and decoder**: 16-bit PCM mono at any rate from 8 to 192 kHz, with an optional `smpl`
  loop chunk. The decoder is strict and size-limited.
- **CLI** `ronin-audio` with `render`, `batch` (a preset folder, `--random` seeds or `--mutate`, plus
  `manifest.json` with seeds and hashes), `validate`, `measure` and `serve`. It never overwrites files
  without `--force`.
- **Web tool**, served on 127.0.0.1:47340:
  - knobs, faders and switches that work from the keyboard;
  - a preset browser by category;
  - seeded randomise and mutate, undo and redo;
  - waveform, spectrum and spectrogram views, and readouts of loudness, peak, DC and length;
  - playback and WAV export at 44.1 or 48 kHz;
  - open, save and drop preset files.
- **Godot runtime** (`godot/addons/ronin_audio/`, MIT): a GDScript port that renders presets to
  `AudioStreamWAV` with loop points. A demo project renders all 56 presets on a thread and plays them.
- **Tests**:
  - unit tests (math, generator, synthesis, WAV, presets, loudness, determinism, quality, source rules);
  - CLI end-to-end tests and tests of the examples;
  - a browser end-to-end test;
  - GDScript unit tests and an input-driven demo test;
  - a parity test with 112 of 112 renders bit-identical between Godot 4.5.1 and Node.
- Documentation: README, architecture, decisions, performance, accessibility, security, verification,
  the measured preset list and examples.
