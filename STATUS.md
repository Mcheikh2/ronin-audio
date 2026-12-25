# Ronin Audio: status

Updated 2026-12-25. Status: **incomplete** (core and Godot runtime done; CLI, web tool, docs next).

## Done

- Deterministic TypeScript core (`src/core/`): own sine/exp2/log2 from exact operations, xoshiro128**
  PRNG, preset schema v1 with validation, renderer (3 voices, PolyBLEP oscillators, noise types, ADSR
  with curves, slide, vibrato, arpeggio, resonant 2-pole filters, distortion, bit crusher, delay, DC
  blocker, fades, loop crossfade, BS.1770-style loudness normalisation), WAV encoder/decoder, analysis.
- 56 original presets in `presets/` (7 per category).
- GDScript runtime in `godot/addons/ronin_audio/` and parity runner: 112 of 112 renders bit-identical.

## Next steps

1. CLI (`src/cli/`): render, batch (folder / random seeds / mutations) with manifest, validate,
   measure, serve.
2. Unit tests, CLI end-to-end tests.
3. Web tool (`app/`), UI end-to-end test, captures.
4. Godot demo scene and capture.
5. Docs, open-source files, fresh-clone check, release artifacts.
