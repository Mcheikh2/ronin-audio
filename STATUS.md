# Ronin Audio: status

Updated 2026-12-26. Version 0.3.1. Status: **alpha**: every required feature is built and exercised by
tests, scripts or captures, on one Windows 11 machine. Reviewed independently on 2026-12-25 (verify agent,
wave 2): verdict **verified with issues**, all of them low; record in [VERIFICATION.md](VERIFICATION.md).
A wave-3 hygiene pass on 2026-12-26 fixed two of those issues (the validators' disagreement, the web
tool's cosmetic ones), tested the 10 000-file limit and added a validator parity test; its record is the
section "Wave 3 improvements" of VERIFICATION.md. A second pass the same day checked 0.3.0 from a
fresh clone and made one flaky check of the Godot demo test independent of frame timing (0.3.1). No person has listened to the sounds (their
quality is measured, not judged by ear).

## Working (each exercised by a test, script or capture)

- **Deterministic synthesis core** (`src/core/`, TypeScript, no Web Audio, no platform math in the render
  path): 3 voices; sine, triangle, PolyBLEP saw and square with duty, four noise types; ADSR with hold and
  curves; pitch slide, vibrato, arpeggio; resonant low-, high- and band-pass filters with sweeps;
  distortion, bit and rate crusher, delay; DC blocker, click-free ends, equal-power loop crossfade;
  loudness normalisation to -18 LUFS (BS.1770-style) under a -1 dBFS ceiling, measured again after the
  gain so it lands on target (fixed in 0.2.0).
- **Versioned JSON presets** (format 1, validated, numbers snapped to a 1/10000 grid) and **56 original
  presets**, 7 in each of hit, jump, pickup, laser, explosion, UI click, footstep and ambience.
- **Seeded generators and mutation** for every category; same seed, same preset, everywhere.
- **Own 16-bit PCM WAV encoder and decoder** at 44.1 and 48 kHz (8 to 192 kHz accepted), with the loop in
  a `smpl` chunk; checked byte for byte and against an independent decoder.
- **Batch CLI**: `ronin-audio batch` from a preset folder (up to 10 000 files, tested), a seed range or
  mutations, with `manifest.json` (seed, preset hash, loudness, WAV hash); byte-identical on a re-run.
  Also `render`, `validate`, `measure`, `serve`.
- **Web tool** on 127.0.0.1:47340: category browser, knobs and faders with readouts, all keyboard
  operable; seeded randomise and mutate, undo and redo; waveform, spectrum and spectrogram views;
  playback; WAV export at 44.1 or 48 kHz equal bit for bit to the Node render; open, save and drop
  presets; strict Content-Security-Policy, Host check, 127.0.0.1 only, no file served from outside its
  folder. The preset list gives each sound the length its render has at the chosen rate.
- **Godot runtime** (`godot/addons/ronin_audio/`, MIT): renders presets to `AudioStreamWAV` with loop
  points; **112 of 112 bundled renders bit-identical** to TypeScript (56 presets at 44.1 and 48 kHz), and
  **708 of 708** on the review's corpus of 118 other presets at 8 to 192 kHz
  (`node scripts/parity-corpus.ts`, then `node scripts/parity.ts --presets scratch/parity-corpus`). A demo
  scene renders all 56 presets on a thread at start and plays them from a list and a pad of keys.
- **One verdict for preset files in both runtimes** (new in 0.3.0): the Godot runtime reads JSON with its
  own strict reader (`rjson.gd`, correctly rounded numbers) and decodes file bytes as Node does
  (`RoninAudio.load_preset`). `npm run parity:validator` gives 3 084 files to both validators: **3 084 of
  3 084 decisions agree**, every accepted preset is identical to the bit and every content refusal names
  the same fields. Against 0.2.0 the same test found 133 differences.
- **Quality enforced in code**: no clipping, no DC, silent ends, loudness on target, even loop seams, on
  every preset at both rates; render speed and memory measured (`docs/PERFORMANCE.md`).
- **Release files** in `builds/ronin-audio/` (npm tarball, Godot addon zip with `LICENSE` and
  `THIRD_PARTY_NOTICES.md` inside `addons/ronin_audio/`, source zip), rebuilt as 0.3.1 from the second wave-3
  pass's last commit and checked (`builds/ronin-audio/BUILD.txt`).

## Tests (2026-12-26)

`npm run test:all` (0.3.1, at 92444d0): typecheck; 94 unit and CLI tests passed, 0 failed; 11 browser checks passed;
389 GDScript checks and 17 demo checks passed; parity 112 of 112; validator parity 3 084 of 3 084. Log:
`tests/last-run.txt`. The builder's record of 0.1.0 is `docs/VERIFICATION.md`; the reviews' are in
`VERIFICATION.md`.

## Fixed in 0.3.1 (second wave-3 pass)

- The Godot demo test checked that pad 5 plays while pad 1's hit (181 ms) still plays, with a frame
  between the two key presses; on a busy machine that frame outlasted the hit and the check failed once in
  four full runs. The keys are now pressed with no frame between them (D28). Only the test changed.

## Fixed in 0.3.0 (wave-3 hygiene pass)

- The Godot runtime and the TypeScript validator disagreed on 133 of 3 084 test files: Godot's JSON parser
  accepted trailing commas, `01`, `1.`, `-.5` and control characters as white space, read
  1e-999999999999 as infinity, and rounded some long numbers to the neighbouring double (a different
  sound for 9 of 21 crafted numbers); reading a file as text dropped a second byte order mark, stopped at
  a NUL byte and misread the bytes F5 to FD. Now both agree on every file (D27).
- Both validators shorten long text in error messages by characters, so they name the same key.
- The web tool's preset list showed a length that differed from the rendered one for 8 of the 49
  one-shot presets at 44.1 kHz and 18 at 48 kHz (Shield Block: 130 ms listed, 250 ms rendered at 44.1 kHz); the DC
  offset readout could show "-0.00".

## Fixed by the review (0.2.0)

- Loudness normalisation missed its target by up to 2.4 dB for presets with quiet tails, and left a sound
  entirely below the -70 LUFS gate unnormalised; bundled presets were not affected and render the same.
- `ronin-audio serve` served files through a directory junction inside its folder.
- A preset with a UTF-8 byte order mark was refused by the CLI but accepted by Godot; a lone UTF-16
  surrogate was accepted by the CLI but refused by Godot. Both runtimes now agree.
- The key hints on four buttons were part of their accessible names ("PlaySPACE").

## Not done or not tested

- Tested on Windows 11 x64 only; Linux, macOS and parity on them not run; the CI workflow never ran.
- No Godot export (export templates are now in the workspace's tools folder, but no export was made); no
  other browser than Chrome; no screen reader.
- Symbolic links to files are not tested: Windows refuses to create one without administrator rights or
  Developer Mode. Directory junctions are tested.
- Reading a preset in Godot takes about 0.47 ms instead of 0.2 ms with the strict reader, and up to about
  0.2 s for the slowest 64 KiB file measured; rendering still dominates loading.
- A `\u0000` escape, a lone surrogate and nesting past 64 levels are refused by both runtimes, but at
  different stages (Godot: invalid JSON; TypeScript: invalid content), so the messages differ.
- Mono only, rendered then played (no real-time synthesis), at most 3 voices and 30 s per preset.
- GDScript renders 13 to 23 times slower than TypeScript (a 4 to 5 s ambience takes about half a second).
- A loop with long attack or release ramps dips once per loop: the bundled presets and the generator use
  none, and a test checks them; the renderer itself does not prevent it yet.
- Very short random presets can keep a DC offset above the 0.003 the bundled presets meet.
- No import of sfxr, bfxr or ZzFX parameter strings.

## Next steps (ROADMAP.md)

1. Run the CI workflow and the parity test on Linux and macOS.
2. Make loops that cannot dip, in the renderer.
3. A Godot import plugin for preset files.
4. Test exported Godot builds.
5. A screen-reader pass of the web tool; Firefox and Safari.
