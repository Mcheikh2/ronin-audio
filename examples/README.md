# Examples

Run each from the repository root after `npm ci`. Node 22.18 or newer runs the TypeScript files
directly.

| Example | Command | What it shows |
| --- | --- | --- |
| [render-wav.ts](render-wav.ts) | `node examples/render-wav.ts presets/laser/coil-snap.json coil-snap.wav 48000` | The library API: validate a preset, render it, write a 16-bit WAV, print its length, loudness and peak. |
| [variations.ts](variations.ts) | `node examples/variations.ts` | Seeded generation and mutation in code. The same seeds give the same presets on every run and machine; the printed hashes do not change. |
| [presets/robot-blip.json](presets/robot-blip.json) | `node src/cli/main.ts render examples/presets/robot-blip.json -o robot-blip.wav` | A hand-written preset: a looping arpeggio through a resonant low-pass sweep, a second voice, and the bit crusher. |
| [presets/door-chime.json](presets/door-chime.json) | `node src/cli/main.ts render examples/presets/door-chime.json -o door-chime.wav` | Two delayed sine voices (a falling third), a quiet vibrato overtone, a feedback delay and a -20 LUFS target. |
| The Godot demo | `godot --path godot` | The GDScript runtime in a game: [godot/demo/demo.gd](../godot/demo/demo.gd) renders every preset on a background thread and plays them from keys, a list and pads. |

`tests/cli/examples.test.ts` runs the two scripts and checks the two presets on every `npm test`.
