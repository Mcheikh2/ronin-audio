# Ronin Audio: status

Updated 2026-12-25. Version 0.2.0. Status: **alpha**: every required feature is built and exercised by
tests, scripts or captures, on one Windows 11 machine. Reviewed independently on 2026-12-25 (verify agent,
wave 2): verdict **verified with issues**, all of them low; record in [VERIFICATION.md](VERIFICATION.md).
No person has listened to the sounds (their quality is measured, not judged by ear).

## Working (each exercised by a test, script or capture)

- **Deterministic synthesis core** (`src/core/`, TypeScript, no Web Audio, no platform math in the render
  path): 3 voices; sine, triangle, PolyBLEP saw and square with duty, four noise types; ADSR with hold and
  curves; pitch slide, vibrato, arpeggio; resonant low-, high- and band-pass filters with sweeps;
  distortion, bit and rate crusher, delay; DC blocker, click-free ends, equal-power loop crossfade;
  loudness normalisation to -18 LUFS (BS.1770-style) under a -1 dBFS ceiling, measured again after the
  gain so it lands on target (fixed in 0.2.0, see below).
- **Versioned JSON presets** (format 1, validated, numbers snapped to a 1/10000 grid) and **56 original
  presets**, 7 in each of hit, jump, pickup, laser, explosion, UI click, footstep and ambience.
- **Seeded generators and mutation** for every category; same seed, same preset, everywhere.
- **Own 16-bit PCM WAV encoder and decoder** at 44.1 and 48 kHz (8 to 192 kHz accepted), with the loop in
  a `smpl` chunk; checked byte for byte and against an independent decoder.
- **Batch CLI**: `ronin-audio batch` from a preset folder, a seed range or mutations, with
  `manifest.json` (seed, preset hash, loudness, WAV hash); byte-identical on a re-run. Also `render`,
  `validate`, `measure`, `serve`.
- **Web tool** on 127.0.0.1:47340: category browser, knobs and faders with readouts, all keyboard
  operable; seeded randomise and mutate, undo and redo; waveform, spectrum and spectrogram views;
  playback; WAV export at 44.1 or 48 kHz equal bit for bit to the Node render; open, save and drop
  presets; strict Content-Security-Policy, Host check, 127.0.0.1 only, no file served from outside its
  folder.
- **Godot runtime** (`godot/addons/ronin_audio/`, MIT): renders presets to `AudioStreamWAV` with loop
  points; **112 of 112 bundled renders bit-identical** to TypeScript (56 presets at 44.1 and 48 kHz), and
  **708 of 708** on the review's corpus of 118 other presets at 8 to 192 kHz
  (`node scripts/parity-corpus.ts`, then `node scripts/parity.ts --presets scratch/parity-corpus`). A demo
  scene renders all 56 presets on a thread at start and plays them from a list and a pad of keys.
- **Quality enforced in code**: no clipping, no DC, silent ends, loudness on target, even loop seams, on
  every preset at both rates; render speed and memory measured (`docs/PERFORMANCE.md`).
- **Release files** in `builds/ronin-audio/` (npm tarball, Godot addon zip, source zip), rebuilt as 0.2.0
  from the review's last commit and checked (`builds/ronin-audio/BUILD.txt`).

## Tests (2026-12-25)

`npm run test:all` at 1246cf5 (0.2.0): typecheck; 89 unit and CLI tests passed, 0 failed; 10 browser
checks passed; 290 GDScript checks and 17 demo checks passed; parity 112 of 112. Log: `tests/last-run.txt`.
The builder's record of 0.1.0 is `docs/VERIFICATION.md`; the review's is `VERIFICATION.md`.

## Fixed by the review (0.2.0)

- Loudness normalisation missed its target by up to 2.4 dB for presets with quiet tails, and left a sound
  entirely below the -70 LUFS gate unnormalised; bundled presets were not affected and render the same.
- `ronin-audio serve` served files through a directory junction inside its folder.
- A preset with a UTF-8 byte order mark was refused by the CLI but accepted by Godot; a lone UTF-16
  surrogate was accepted by the CLI but refused by Godot. Both runtimes now agree.
- The key hints on four buttons were part of their accessible names ("PlaySPACE").

## Not done or not tested

- Tested on Windows 11 x64 only; Linux, macOS and parity on them not run; the CI workflow never ran.
- No Godot export (export templates are not installed); no other browser than Chrome; no screen reader.
- The Godot runtime accepts a trailing comma and a `\u0000` escape that the CLI refuses (documented in
  `docs/PRESET_FORMAT.md`; check hand-edited presets with `ronin-audio validate`).
- Symbolic links to files and the 10 000-file limit of batch input are not tested.
- Mono only, rendered then played (no real-time synthesis), at most 3 voices and 30 s per preset.
- GDScript renders 13 to 23 times slower than TypeScript (a 4 to 5 s ambience takes about half a second).
- A loop with long attack or release ramps dips once per loop: the bundled presets and the generator use
  none, and a test checks them; the renderer itself does not prevent it yet.
- No import of sfxr, bfxr or ZzFX parameter strings.

## Next steps (ROADMAP.md)

1. Run the CI workflow and the parity test on Linux and macOS.
2. Make loops that cannot dip, in the renderer.
3. A Godot import plugin for preset files.
4. Test exported Godot builds once templates are available.
5. A screen-reader pass of the web tool; Firefox and Safari.
6. Make the Godot runtime refuse what the CLI refuses (trailing commas, `\u0000`).
