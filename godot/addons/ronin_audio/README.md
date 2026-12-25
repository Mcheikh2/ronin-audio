# Ronin Audio runtime for Godot 4.5

Renders [Ronin Audio](../../../README.md) sound presets (small JSON files) to `AudioStreamWAV` at run
time, in plain GDScript. A game can ship a folder of presets of a few hundred bytes each instead of WAV
files, and render them while it loads.

The renderer is a line-by-line port of the TypeScript core of Ronin Audio. For the same preset and sample
rate it produces the same samples, bit for bit, as the web tool and the command-line tool. This is
measured, not assumed: `npm run parity` in the repository renders all 56 bundled presets at 44 100 Hz and
48 000 Hz with both renderers and compares the float64 samples and the 16-bit PCM bytes. The last run
found 112 of 112 renders identical (`docs/parity-report.json`, Godot 4.5.1, Windows x86-64).

Licence: MIT (this folder only; see `LICENSE` and `THIRD_PARTY_NOTICES.md`: the folder holds no third-party
material). The rest of the Ronin Audio repository is Apache-2.0.

## Install

Copy this folder to `res://addons/ronin_audio/` in your project. It is a script library, not an editor
plugin: there is nothing to enable. Godot registers the class name `RoninAudio` the next time the editor
scans the project (or after `godot --headless --path <project> --import`).

Requirements: Godot 4.5 (tested with 4.5.1). GDScript only, no GDExtension, works with every renderer.

## Use

```gdscript
# One call: preset file to a playable stream (null, with the reasons in the error log, if it is invalid).
var stream := RoninAudio.load_stream("res://sfx/coil-snap.json")
$AudioStreamPlayer.stream = stream
$AudioStreamPlayer.play()
```

```gdscript
# Step by step, to show validation errors yourself or to read the samples.
var parsed := RoninAudio.load_preset("res://sfx/coil-snap.json")
if not parsed["ok"]:
	for message in parsed["errors"]:
		print(message)            # e.g. "voices[0].freq: 30000 is outside 20 to 20000"
	return
var rendered := RoninAudio.render(parsed["preset"], 44100)
# rendered["samples"]: PackedFloat64Array, mono, -1..1
# rendered["loop_end"]: sample index where a looping preset wraps, -1 for a one-shot
var stream := RoninAudio.to_stream(rendered)   # 16-bit AudioStreamWAV, forward loop if the preset loops
```

| Function | Returns |
| --- | --- |
| `load_preset(path)` | `{"ok": true, "preset": Dictionary}` or `{"ok": false, "errors": PackedStringArray}`; reads the file as the TypeScript CLI does (64 KiB at most, UTF-8, one byte order mark dropped) |
| `parse_preset_text(text)` | the same, for preset JSON text already in a `String` |
| `parse_preset(value)` | the same, for a value already parsed from JSON or built in code |
| `render(preset, sample_rate = 44100)` | `{"samples", "sample_rate", "loop_end", "norm_gain"}`; `{}` if the rate is outside 8 000 to 192 000 |
| `to_pcm16(samples)` | 16-bit little-endian PCM bytes, the same rounding as the WAV export of the web tool |
| `to_stream(rendered)` | `AudioStreamWAV` (16-bit mono; `LOOP_FORWARD` from 0 to `loop_end` for looping presets) |
| `stream_from_text(text, sample_rate = 44100)` | `AudioStreamWAV`, or `null` if the preset is invalid |
| `load_stream(path, sample_rate = 44100)` | `AudioStreamWAV`, or `null` (the reasons in the error log); `load_preset()` then `render()` |

## Render cost

GDScript is interpreted, so rendering is far slower than in the browser. On the test machine (Godot 4.5.1,
Windows 11, one thread) the 56 bundled presets, 53.1 s of audio at 44 100 Hz, rendered in 4.2 to 5.8 s of
GDScript time, 9 to 13 times faster than real time; the TypeScript renderer in Node needs 0.2 to 0.35 s
for the same work. A 0.26 s laser takes about 10 ms, a 4 s looping ambience about 0.5 s.

So render at load time and keep the streams, or render on a background thread. The functions are static
and keep no shared state, so several threads may render at once. The demo (`res://demo/demo.gd`) renders
the whole library on one `Thread` while its window stays responsive.

## Validation and limits

Every preset is validated before it is rendered: unknown keys, wrong types, values out of range,
non-finite numbers and names with control characters are refused with a message naming the field.
`format` and `version` are required. Limits: 30 s of audio, 3 voices, 16 arpeggio steps, 64 KiB of JSON.
All numbers are snapped to a 1/10 000 grid on load, in both runtimes, so a preset saved by the web tool
renders the same here.

The JSON itself is read by `rjson.gd`, a strict reader written for this addon, not by Godot's `JSON`
class (which accepts trailing commas, numbers such as `01` or `1.`, control characters as spaces, and
rounds some numbers to a different double). It accepts and refuses what JavaScript's `JSON.parse` does,
so the addon and the TypeScript validator (web tool, CLI) take the same decision on every file, and it
reads every number as the same double, so a number near a grid boundary snaps the same way in both.
Three inputs a Godot string cannot hold are refused as invalid JSON here and by the TypeScript validator
for their content: a `\u0000` escape, a lone UTF-16 surrogate such as `\ud800`, and nesting deeper than
64 levels (a preset nests 5 levels deep). `npm run parity:validator` in the repository checks the two
validators against 3 084 files: the bundled presets, layouts and number spellings, every schema field at
and past its limits, JSON at the edges of the grammar, invalid UTF-8 and seeded random edits.

Reading costs far less than rendering: about 0.2 ms for a bundled preset on the test machine, and under
0.25 s for the slowest 64 KiB file measured (`res://tests/parse_bench.gd` in the repository).

## Files

| File | Contents |
| --- | --- |
| `ronin_audio.gd` | the public API above (`class_name RoninAudio`) |
| `rpreset.gd`, `preset_schema.gd` | validation; `preset_schema.gd` is generated from the TypeScript schema |
| `rjson.gd` | the strict JSON reader, with correctly rounded numbers |
| `rrender.gd` | the renderer: oscillators, envelopes, filters, effects, normalisation |
| `rmath.gd` | the exact math (polynomial sine, exp2, log2) that keeps both runtimes identical |
| `rprng.gd` | the xoshiro128** random generator used for noise |
| `rloudness.gd` | BS.1770-style loudness, for normalising to a LUFS target |
| `LICENSE`, `THIRD_PARTY_NOTICES.md` | the MIT licence; the algorithms and references the code follows |

Do not edit the renderer here without changing `src/core/render.ts` the same way: the parity test in the
repository will fail, on purpose.
