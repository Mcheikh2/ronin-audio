/**
 * Writes docs/PRESET_FORMAT.md from the schema table (src/core/schema.ts), so the reference can never
 * drift from the validator. A unit test (tests/unit/lint.test.ts) checks that the file is current.
 *
 *   node scripts/gen-preset-doc.ts
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { MAX_PRESET_BYTES, MAX_SECONDS, MAX_VOICES, PRESET_FORMAT, PRESET_SCHEMA, PRESET_VERSION, type Field } from "../src/core/index.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const DOC_PATH = join(ROOT, "docs", "PRESET_FORMAT.md");

const CURVE = "Shape of the stage: 0 is a straight line, positive values start fast and end slow, negative values start slow and end fast.";

const NOTES: Record<string, string> = {
  format: `Required. Always \`"${PRESET_FORMAT}"\`.`,
  version: `Required. Always ${PRESET_VERSION}. A file with a higher version is refused with a message that names the version.`,
  name: "Shown in the tools and used, as a slug, in exported file names. Control characters, bidirectional overrides and lone UTF-16 surrogates are refused.",
  category: "Groups presets in the browser and picks the generator used by Randomise; `other` is for anything else.",
  seed: "Seeds the noise of every voice (xoshiro128**, one stream per voice). Two presets that differ only in the seed sound alike, not the same.",
  voices: `One to ${MAX_VOICES} voices, added together.`,
  "voices[].wave": "Oscillator. `square` and `saw` are band-limited (PolyBLEP); `noise` uses the noise type below.",
  "voices[].noise": "Noise colour when the wave is `noise`: `white`; `pink` (falls 3 dB per octave); `brown` (falls 6 dB per octave); `metal` (a 15-bit shift register: periodic and buzzy).",
  "voices[].freq": "Pitch of the oscillator. For noise it is the rate at which new noise values are drawn: lower rates sound rougher and darker.",
  "voices[].duty": "Pulse width of the square wave; 0.5 is a square.",
  "voices[].dutySweep": "Change of the pulse width per second, kept within 0.05 to 0.95.",
  "voices[].start": "Delay before this voice starts.",
  "voices[].gain": "Level of this voice before the voices are added.",
  "voices[].env": "Attack, decay, sustain level, hold and release. Each stage has a minimum length (attack 0.5 ms, decay 1 ms, release 1 ms), so no stage can click.",
  "voices[].env.attack": "Time from silence to full level.",
  "voices[].env.decay": "Time from full level down to the sustain level.",
  "voices[].env.sustain": "Level held after the decay, as a fraction of full level.",
  "voices[].env.sustainTime": "How long the sustain level is held before the release.",
  "voices[].env.release": "Time from the sustain level to silence.",
  "voices[].env.attackCurve": CURVE,
  "voices[].env.decayCurve": CURVE,
  "voices[].env.releaseCurve": CURVE,
  "voices[].slide": "A pitch slide from the start of the voice.",
  "voices[].slide.semitones": "Pitch change over the slide time; 12 is one octave up, -12 one octave down.",
  "voices[].slide.time": "Duration of the slide; afterwards the pitch stays at the end value.",
  "voices[].slide.curve": "Shape of the slide, as for the envelope curves.",
  "voices[].vibrato": "A periodic pitch wobble.",
  "voices[].vibrato.depth": "Depth of the wobble (0 is off).",
  "voices[].vibrato.rate": "Speed of the wobble.",
  "voices[].vibrato.delay": "Time before the wobble starts.",
  "voices[].arp": "An arpeggio: pitch offsets played one after another.",
  "voices[].arp.steps": "Up to 16 offsets in semitones, for example `[0, 4, 7]` for a major chord. Empty: no arpeggio.",
  "voices[].arp.stepTime": "Length of each step.",
  "voices[].arp.loop": "Repeat the steps for the whole sound instead of staying on the last one.",
  "voices[].filter": "A resonant state-variable filter (Andrew Simper's form) on this voice.",
  "voices[].filter.type": "`lowpass`, `highpass`, `bandpass`, or `none`.",
  "voices[].filter.cutoff": "Cutoff frequency at the start of the voice.",
  "voices[].filter.resonance": "Emphasis at the cutoff: Q from 0.5 at 0 to 20 at 1. Stable at every setting.",
  "voices[].filter.sweep": "Cutoff movement in octaves per second.",
  "voices[].filter.envAmount": "Octaves the envelope moves the cutoff at full level.",
  fx: "Effects on the sum of the voices, in this order: distortion, bit crusher, delay.",
  "fx.distortion": "A soft clipper.",
  "fx.distortion.drive": "Gain into the clipper.",
  "fx.distortion.mix": "Share of the clipped signal; 0 is off.",
  "fx.crush": "A bit crusher.",
  "fx.crush.bits": "Bit depth; 16 is off.",
  "fx.crush.downsample": "Hold every value for this many samples; 1 is off.",
  "fx.delay": "A feedback delay. The sound is extended until the echoes fall below 0.001 (-60 dB), at most 64 echoes. Looping presets skip it.",
  "fx.delay.time": "Time between echoes.",
  "fx.delay.feedback": "Level of each echo relative to the one before.",
  "fx.delay.mix": "Level of the echoes; 0 is off.",
  master: "Level, normalisation and looping of the finished sound.",
  "master.gain": "Gain before normalisation. With `normalize: none` it is the only level control.",
  "master.normalize": "`loudness` sets the integrated loudness (BS.1770-style) to the target in LUFS; `peak` sets the sample peak to the target in dBFS; `none` keeps the level. In every mode the peak stays under the ceiling.",
  "master.target": "LUFS for `loudness`, dBFS for `peak`; unused for `none`.",
  "master.ceiling": "Highest sample peak allowed. When the loudness target would need more, the sound stays quieter than the target.",
  "master.loop": "Make a seamless loop: the end is cross-faded into the start (equal power), and WAV files carry loop points. Give looping presets no attack and no release (0): the crossfade joins the ends, and envelope ramps there make the level dip once per loop.",
  "master.crossfade": "Length of the loop's cross-fade; only used for loops.",
};

const fmt = (x: number): string => (Number.isInteger(x) ? String(x) : String(x)).replace(/^-/, "−");

function describe(field: Field): { type: string; range: string; def: string; unit: string } {
  switch (field.kind) {
    case "number":
      return { type: "number", range: `${fmt(field.min)} to ${fmt(field.max)}`, def: fmt(field.default), unit: field.unit };
    case "int":
      return { type: "integer", range: `${fmt(field.min)} to ${fmt(field.max)}`, def: fmt(field.default), unit: field.unit };
    case "enum":
      return { type: "text", range: field.values.map((v) => `\`${v}\``).join(", "), def: `\`${field.default}\``, unit: "" };
    case "bool":
      return { type: "true or false", range: "", def: String(field.default), unit: "" };
    case "string":
      return { type: "text", range: `up to ${field.maxLength} characters`, def: `\`${field.default}\``, unit: "" };
    case "const":
      return { type: typeof field.value === "number" ? "number" : "text", range: `exactly \`${JSON.stringify(field.value)}\``, def: "required", unit: "" };
    case "object":
      return { type: "object", range: "", def: "", unit: "" };
    case "array": {
      const item = describe(field.of);
      const items = field.of.kind === "object" ? "objects" : `${item.type}s, each ${item.range}`;
      return { type: "list", range: `${field.minItems} to ${field.maxItems} ${items}`, def: field.defaultItems ? `${field.defaultItems} item` : "empty", unit: item.unit };
    }
  }
}

function rows(field: Field, path: string, out: string[]): void {
  if (path) {
    const d = describe(field);
    const note = NOTES[path];
    if (note === undefined) throw new Error(`no description for ${path}: add one to scripts/gen-preset-doc.ts`);
    out.push(`| \`${path}\` | ${d.type} | ${d.range} | ${d.def} | ${d.unit} | ${note} |`);
  }
  if (field.kind === "object") {
    for (const [key, child] of Object.entries(field.fields)) rows(child, path ? `${path}.${key}` : key, out);
  } else if (field.kind === "array" && field.of.kind === "object") {
    for (const [key, child] of Object.entries(field.of.fields)) rows(child, `${path}[].${key}`, out);
  }
}

export function generate(): string {
  const table: string[] = [];
  rows(PRESET_SCHEMA, "", table);
  const example = readFileSync(join(ROOT, "presets", "laser", "coil-snap.json"), "utf8").trimEnd();
  return `# Preset format, version ${PRESET_VERSION}

<!-- Generated by scripts/gen-preset-doc.ts from src/core/schema.ts. Do not edit by hand. -->

A preset is a small JSON file that describes one sound. The web tool, the command-line tool and the
Godot runtime read the same files and render them to the same samples.

## Rules

* \`format\` and \`version\` are required. Every other key may be left out and takes its default.
* Unknown keys are errors, as are wrong types, numbers outside their range, and non-finite numbers.
  All errors are reported together, each with the path of the field (\`voices[0].freq: 30000 is outside
  20 to 20000\`).
* Numbers are snapped to a grid of 1/10 000 when the file is read, in every runtime, so a value typed
  in the web tool and read back from the saved file renders the same.
* Limits: ${MAX_VOICES} voices, ${MAX_SECONDS} s of sound (including delay echoes), 16 arpeggio steps, ${MAX_PRESET_BYTES / 1024} KiB of JSON.
* The preset hash in a batch manifest is the SHA-256 of the preset's canonical JSON: every field
  present, keys sorted, no spaces.
* Files are UTF-8 (an invalid byte sequence reads as U+FFFD); a byte order mark at the start is
  ignored. The JSON is read strictly, as JavaScript's \`JSON.parse\` reads it: no trailing commas, no
  comments, no numbers such as \`01\`, \`1.\` or \`.5\`, no raw control characters in text. Every runtime
  takes the same decision on a file and reads every number as the same double (the Godot runtime has
  its own JSON reader for this since 0.3.0). The Godot runtime refuses three inputs as invalid JSON that
  the TypeScript validator refuses for their content: a \`\\u0000\` escape, a lone UTF-16 surrogate such
  as \`\\ud800\`, and nesting deeper than 64 levels.

## An example

\`presets/laser/coil-snap.json\`, as the web tool saves it:

\`\`\`json
${example}
\`\`\`

## Fields

| Key | Type | Range | Default | Unit | Meaning |
| --- | --- | --- | --- | --- | --- |
${table.join("\n")}
`;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  writeFileSync(DOC_PATH, generate());
  console.log(`wrote ${DOC_PATH}`);
}
