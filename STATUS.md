# Ronin Audio: status

Updated 2026-12-25. Status: **incomplete** (just started).

## Plan

1. Research competitors (sfxr, bfxr, jsfxr, jfxr, ChipTone, ZzFX, Godot sfxr addons) into `research/ronin-audio.md`.
2. Deterministic synthesis core in TypeScript (`src/core/`): own math (sine, exp2, log2) built from
   +, -, *, / and sqrt only, so Node, the browser and GDScript can produce the same bits; oscillators,
   ADSR with curves, pitch slide, vibrato, arpeggio, resonant 2-pole filters, distortion, bit crusher,
   delay, up to 3 voices; versioned JSON presets; a 16-bit PCM WAV encoder; loudness, peak and DC
   measurement.
3. CLI: render one preset, batch a preset folder or a seed range into WAV files with a manifest.
4. Web tool (Vite + TypeScript) on 127.0.0.1:47340: bench-oscilloscope look, keyboard-accessible knobs,
   preset browser, randomise and mutate with seeds, waveform and spectrum, playback, WAV export.
5. GDScript runtime in `godot/addons/ronin_audio/` (MIT) and a parity test against the TypeScript
   renderer on 50+ presets.
6. Tests, captures, docs, release artifacts in `builds/ronin-audio/`.

## Next steps

- Research, then the core.
