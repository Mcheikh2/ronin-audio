# Decisions

Each entry says what was decided, why, and what it costs. They were taken while building 0.1.0 on
2026-12-25, without anyone to ask; the reasons are recorded so they can be revisited.

## D1. Scope

The sfxr family (sfxr, jsfxr, bfxr2, jfxr, ZzFX, ChipTone) is free, loved and mostly maintained. Ronin
Audio does not try to beat it on synth variety. It goes after what the research did not find there:
bit-identical rendering across a browser, a build tool and a game engine; rendering at run time in
Godot; loudness-matched levels; click-free, unclipped files checked by tests; reproducible batches with a
manifest; seamless loops; a keyboard-accessible editor. Not attempted: bfxr2's 23 synths, ChipTone's
sampler and sequencer, stereo, real-time synthesis, importing other tools' parameter strings.

## D2. Render in plain arithmetic, never with Web Audio or library math

Web Audio, `Math.sin`, `Math.exp` and `Math.pow` are not specified to the bit and differ between engines
and C libraries. The renderer uses only `+ - * /`, comparisons, `floor` and `sqrt(2)`, all correctly
rounded in IEEE-754 doubles, and its own polynomial `sin2pi` (Taylor to u^17 after range reduction,
largest error 4.4e-14), `exp2` (Taylor with a power-of-two table, clamped to +-64) and `log2` (mantissa
reduction and an atanh series). Cost: slower than library math, and every new module must be written
from the same operations in both languages. A lint test enforces the rule in both code bases.

## D3. Constants as exact binary fractions

Decimal constants are written as `a / b` with `b` a power of two (TypeScript) and as
`float(a) / float(b)` (GDScript), so both languages build the same double. Porting showed that Godot's
number parser does not round some 17-digit literals the way JavaScript does; integer division of exactly
representable integers is exact in both.

## D4. Snap preset numbers to 1/10 000 on load

Both runtimes round every preset number to the nearest 1/10 000 when they read a file. Two JSON parsers
that disagree by one ulp on a literal then still produce the same double, and a value typed in the web
tool renders the same after a save and a reload. Cost: no parameter is finer than 0.0001 in its own unit
(for frequency, 0.0001 Hz).

## D5. A strict, versioned preset format

`format: "ronin-audio-preset"` and `version: 1` are required; unknown keys, wrong types, out-of-range and
non-finite numbers are errors, all reported at once with their paths. A newer version is refused with a
message rather than half-read. Early on, an empty object `{}` was accepted as a default preset; it is now
refused ("format: missing"), in both runtimes, because a stray JSON file should not render as a beep.
The schema is one table (`src/core/schema.ts`) from which the GDScript validator and
`docs/PRESET_FORMAT.md` are generated.

## D6. xoshiro128** with lowbias32 seeding, one stream per voice

32-bit arithmetic is easy to make identical in JavaScript (`Math.imul`, `>>> 0`) and GDScript (64-bit
integers masked to 32 bits). xoshiro128** is small and statistically good; lowbias32 spreads nearby seeds
(1, 2, 3) into unrelated states. Each voice gets its own stream, so adding a voice does not change the
noise of the others. Tested against BigInt reference implementations and with a chi-square test.

## D7. A trapezoidal state-variable filter

The filter is Andrew Simper's linear trapezoidal SVF rather than an RBJ biquad, because its coefficients
can change every control block without blowing up, which sweeps and envelope modulation need. Resonance
maps 0..1 to Q 0.5..20. A test sweeps the cutoff across the whole range at full resonance at 8 and 48 kHz
and checks the output stays finite and bounded.

## D8. Band-limited oscillators and clocked noise

Saw and square use PolyBLEP corrections (tested: aliasing at least 10 dB below the naive waveforms); the
square's duty-cycle DC is removed. Noise is drawn at a clock rate (the voice frequency, at most the
sample rate), which gives sfxr-style control over its colour. Pink noise uses Paul Kellet's published
"economy" filter, brown a leaky integrator, metal a 15-bit linear feedback shift register.

## D9. No clicks by construction

Envelope stages have minimum lengths (attack 0.5 ms, decay 1 ms, release 1 ms); one-shots get a 1 ms
fade-in and a 5 ms smoothstep fade-out, and their first and last samples are exactly zero; a 15 Hz DC
blocker runs before the fades. The quality test checks every bundled preset at both rates. Cost: the
sharpest possible attack is 0.5 ms.

## D10. Loudness normalisation, -18 LUFS under a -1 dBFS ceiling by default

Peak normalisation makes a long explosion far louder than a short blip with the same peak. The default
mode measures integrated loudness BS.1770-style (K-weighting by bilinear transform with the
parameterisation popularised by pyloudnorm, 400 ms blocks every 100 ms, gates at -70 LUFS and -10 LU)
and scales to the target, then lowers the gain if the sample peak would pass the ceiling. -18 LUFS leaves
room under -1 dBFS for most sounds; 13 of the 56 bundled presets still hit the ceiling first and end up
quieter ([PRESETS.md](PRESETS.md)). The ceiling is a sample peak, not a true peak (inter-sample peaks are
not measured).

**Short sounds.** BS.1770 defines no integrated loudness for a signal shorter than one 400 ms block;
other tools return NaN there. Ronin Audio measures such a sound over its whole length as one block, with
the same gates. That is an extension of the standard, stated wherever loudness is shown.

## D11. Loops skip the delay; the loop is the whole file

An echo tail cannot wrap around a loop seam cleanly, so the delay is skipped for looping presets (the
editor says so on the effects page). The loop cross-fades its last `crossfade` seconds into its start
with an equal-power curve, and the loop points cover the whole file, so any player that loops the file
plays it seamlessly. The quality test checks that the seam step is no larger than the largest step
inside the loop.

**Loops have no attack or release ramp (added late, after a measurement).** The first ambience presets had
attack and release times as long as their crossfade. The crossfade then mixed a fading-in start with a
fading-out end, and the level dipped once per loop. Measured as RMS over 50 ms windows at 44.1 kHz, the
crossfade of five of the seven went 3.6 dB (Cave Air) to 11.4 dB (Space Station) below the quietest
window of the rest of the loop. The renderer stays as it is; the bundled
ambiences and the ambience generator now use attack 0 and release 0 (the minimum stages, 0.5 and 1 ms),
with the ramp time moved into the sustain so each loop keeps its length. Afterwards no crossfade is more
than 0.4 dB below the quietest or 0.7 dB above the loudest window of the rest of its loop. The quality test
now fails a loop whose crossfade is more than 1.5 dB outside that range, on every bundled loop at both
rates and on 12 generated ambiences; it failed on the old presets and on the old generator. The format
reference tells preset authors the same. Making the renderer ignore ramps on loops would protect
hand-made presets too, but it changes the meaning of two fields and both runtimes, so it waits (ROADMAP).

## D12. Mono, 16-bit, 44.1 and 48 kHz in the editor

Game sound effects are mostly mono and placed by the engine. The editor offers the two common rates; the
CLI takes any integer rate from 8 000 to 192 000 Hz, 48 000 by default. WAV output is 16-bit PCM with the
same rounding as the GDScript runtime's `to_pcm16`, so the PCM bytes match too.

## D13. Toolchain: Node's own TypeScript support, node --test, Vite

* Node 22.18+ runs `.ts` files directly (type stripping), so the CLI, tests and scripts need no build
  step; only erasable syntax is allowed (`erasableSyntaxOnly`: no enums, no parameter properties).
  TypeScript 5.9.3 checks types and emits `dist/` for the package.
* Tests use `node --test` rather than Vitest: no extra dependency, and the test runner is the same Node
  that runs the code.
* The web tool is built with Vite 8 (Rolldown). Its modulepreload polyfill is turned off because every
  browser that runs module workers supports modulepreload; the shipped JavaScript is then all ours.
* Dependencies are dev-only and pinned to exact versions; the package has no runtime dependencies.

## D14. The browser renders in a worker, latest request wins

Rendering a 5 s ambience takes about 50 ms in the worker. Edits post the preset to one worker; the client
keeps one request in flight and replaces the queued one, so dragging a knob never builds a backlog. Web
Audio only plays the finished buffer, and the exported WAV is encoded from the same samples the scope
shows (the browser test compares it with the Node render bit for bit).

## D15. Content-Security-Policy everywhere, from one source

`src/cli/csp.ts` holds the policy: same-origin scripts, styles, fonts and workers; no inline code; blob
and data only for images and media. `ronin-audio serve` sends it as a header (with `frame-ancestors
'none'`); the Vite build writes it into `index.html` as a meta tag (without `frame-ancestors`, which a
meta tag cannot carry). Assets are never inlined, so the policy needs no `data:` for fonts or scripts.
The browser test records violations and fails on any.

## D16. An own static server instead of `vite preview`

The package ships the built tool and needs a way to open it without dev dependencies. `serve` is about
150 lines on `node:http`: 127.0.0.1 only, GET and HEAD only, a Host check against DNS rebinding,
refusal of traversal, symlinks and odd paths, and security headers. Each refusal has a test.

## D17. `?mute=1`

The RONIN capture tool starts Chrome without `--mute-audio`, and a capture should not play sound on the
build machine. The web tool takes `?mute=1` and plays through a zero gain; everything else behaves the
same. The browser test also launches Chrome with `--mute-audio`.

## D18. The Godot addon lives inside the demo project

`godot/addons/ronin_audio/` is the real addon path of the project in `godot/`, so the demo, the GDScript
tests and the parity renderer use exactly what a game would copy, and the release zip is built from that
folder. The addon folder has its own MIT licence (the Godot ecosystem norm); the rest is Apache-2.0.

## D19. GDScript speed is measured and shown, not hidden

GDScript renders about 10 times faster than real time on the build machine, about 13 to 23 times slower
than the TypeScript renderer. The runtime therefore keeps static, state-free functions (safe on threads), and
the demo renders its library on one background thread and shows each render time, so the cost is visible
to anyone evaluating it. A GDExtension port would be faster but would add native builds per platform; not
now (ROADMAP.md).

## D20. The demo looks up the capture helper at run time

The demo first referred to the `RoninCapture` autoload by name. The demo input test, which loads the
scene from a `-s` script where autoloads are not yet registered as names, failed to compile it. The demo
now uses `get_node_or_null("/root/RoninCapture")`, so the scene also loads in a project that copies only
the runtime addon.

## D21. One `slug` function for file names

Exported file names come from preset names in the web tool and in the CLI. `slug()` lives in the core
(NFKD, lower case, ASCII letters and digits joined by `-`, at most 48 characters, `sound` if nothing is
left), so both name files the same way and no preset name can produce a path.

## D22. Batches never overwrite by surprise, and say what they made

A batch checks every target before writing anything and refuses to start if one exists without
`--force`. WAVs are written to a temporary file and renamed. The manifest records, per file, the seed
that reproduces it, the SHA-256 of the preset's canonical JSON (sorted keys, every field present) and
the SHA-256 of the WAV, so a pack can be checked and rebuilt.

## D23. Original presets, made for this project

The 56 presets (7 per category) were written for Ronin Audio, by ear and by reading the measurements, and
the generator rules were designed from the parameter ranges. No preset or code from sfxr, bfxr, jsfxr,
jfxr, ZzFX or ChipTone was copied or consulted beyond their public README text.

## D24. Bench-instrument art direction

The editor looks like a bench oscilloscope and signal generator: charcoal panels, a cream graticule, one
signal-yellow trace, engraved labels in Barlow Semi Condensed (bundled, OFL), knobs and faders with
numeric readouts, no glow or gradients. The Godot demo uses the same palette and font so the two read as
one product.

## Decisions taken by the independent review (2026-12-25)

These were taken by the verify agent of wave 2, which reviewed 0.1.0 and fixed what it found. The
review record is [VERIFICATION.md](../VERIFICATION.md) in the project root.

## D25. Loudness normalisation measures again after its gain

0.1.0 computed one gain from the loudness of the sound at its own level. BS.1770's absolute gate
(-70 LUFS) does not move with the gain, so blocks of a quiet tail can enter or leave the measure once the
gain is applied. The review found renders up to 2.4 dB off target (a mutated Electric Field ambience at
-15.61 LUFS instead of -18; a sine with voice and master gain at -30 dB at -19.31 LUFS), and a sound
entirely below the gate at its own level (both gains at -48 dB) was not normalised at all and stayed
near -96 dBFS. Every bundled preset was on target, so the tests did not see it.

Now the renderer measures the gated loudness again at the new gain and corrects the gain up to three
times, keeping the gain that came closest; a sound with no block above the gate starts from the mean of
all its blocks. The blocks are K-weighted once and only rescaled, so the extra measurements cost little.
A sound whose gated blocks do not change keeps its first gain bit for bit: every bundled preset renders
the same samples as in 0.1.0 (the pinned digests did not change). Presets that missed the target render
differently, which the changelog counts as a breaking change, hence 0.2.0. Digital silence still stays
silent.

## D26. Byte order marks, lone surrogates, symbolic links

* A preset file that starts with a UTF-8 byte order mark (as Windows Notepad can save one) is accepted:
  the mark is dropped before parsing, in the TypeScript validator and in the GDScript runtime. 0.1.0's
  CLI refused it while Godot accepted it.
* A string with a lone UTF-16 surrogate (`\ud800` in JSON) is refused by the TypeScript validator.
  Godot's JSON parser refuses it too, so the two runtimes now agree. Two differences remain: Godot's
  parser accepts a trailing comma and reads a `\u0000` escape as U+FFFD, where the TypeScript validator
  refuses both. Matching them would need a JSON parser of our own in GDScript; the format reference
  says to check hand-edited presets with `ronin-audio validate` instead.
* `ronin-audio serve` resolves every file it is asked for and serves it only if the real path is inside
  the folder it serves: 0.1.0 checked only the last part of the path, so a directory junction or symbolic
  link inside the folder could serve files from outside it.

## Decisions of the wave-3 hygiene pass (2026-12-26)

## D27. The Godot runtime reads JSON with its own strict reader

The review of 0.1.0 found that Godot's JSON parser accepts a trailing comma and reads a `\u0000` escape as
U+FFFD where the TypeScript validator refuses both (D26 left that open). A test that gives the same files
to both validators (`scripts/validator-parity.ts`, 3 084 files) found much more against 0.2.0: 133 files
differed. Godot's parser also treats any control character as white space, reads `01`, `1.` and `-.5`,
lets raw tabs and line breaks into text, reads 1e-999999999999 as infinity and the subnormal numbers as 0,
and rounds some long numbers to the neighbouring double, so a number just above the midpoint between
two doubles could snap to the other side of the 1/10 000 grid and render a different sound (9 of 21
crafted cases). `FileAccess.get_as_text()` also drops a second byte order mark, stops at a NUL byte, and
reads F5 to FD as the start of a long UTF-8 sequence, where Node reads each as one invalid byte.

So 0.3.0 reads preset JSON with `addons/ronin_audio/rjson.gd`: the grammar of RFC 8259 as `JSON.parse`
reads it, numbers converted with correct rounding (Clinger's exact fast path for up to 15 digits, exact
big-integer arithmetic otherwise, round half to even), and files read through `RoninAudio.load_preset()`,
which decodes the bytes as Node does (see `RPreset.parse_bytes`). The validator parity test now finds
no difference in 3 084 files, and `npm run test:all` runs it.

* Three inputs cannot be held by a Godot string or a GDScript call stack: a `\u0000` escape (a Godot
  `String` cannot hold U+0000), a lone surrogate, and very deep nesting. The reader refuses them as
  invalid JSON. `JSON.parse` accepts them and the TypeScript validator then refuses the preset for its
  content (a name with a control character, a name with a lone surrogate, an unknown key), so the
  decision is the same and only the message differs. Nesting is cut at 64 levels; a preset nests 5 deep.
* The reader costs time: on the build machine the 56 demo presets take about 11 to 13 ms to read instead
  of about 1 ms with Godot's parser, and the slowest 64 KiB file measured (thousands of 17-digit or
  800-digit numbers) about 0.1 to 0.2 s instead of under 1 ms. Rendering one bundled preset takes 10 ms to
  0.5 s, so reading stays a small part of loading. Measured with `res://tests/parse_bench.gd`.
* `safeText()` in the TypeScript core now shortens text by characters (code points), as GDScript does,
  so the two validators name an unknown key with emoji in it the same way, and a cut never splits a
  surrogate pair.
* Godot now refuses some files that 0.2.0 accepted (a trailing comma, for example), and a few numbers
  read differently, so presets that relied on them render differently or not at all: hence 0.3.0.

## D28. Tests that play sounds never wait a frame between the press and the check

A second wave-3 pass ran `npm run test:all` from a fresh clone of 0.3.0 and the demo test failed one
check: pad 5 was to play while pad 1's hit, 181 ms long, still played, and one frame on a busy machine
outlasted the hit. Godot handles a key pushed into the viewport before `push_input()` returns, so a test
that needs two sounds at once presses both keys with no frame between them and checks the first sound's
own player. Waiting longer or retrying would only make the failure rarer. The fix changes a test only;
the release files were still rebuilt, as 0.3.1, because each rebuild gets a new version (D-026 of the
workspace).

