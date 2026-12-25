# Changelog

All notable changes to Ronin Audio are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html). For a sound library, a change that makes an
existing preset render different samples counts as a breaking change.

## Unreleased

Nothing yet.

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
