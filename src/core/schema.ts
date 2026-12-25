/**
 * The preset format, version 1, as one declarative table.
 *
 * This table is the single source of truth for validation, defaults, number snapping, the web tool's
 * control ranges and units, and the GDScript validator (scripts/gen-godot-schema.ts writes it into
 * godot/addons/ronin_audio/preset_schema.gd; a test checks that file is current).
 */

export type Scale = "linear" | "log";

export interface NumberField {
  kind: "number";
  min: number;
  max: number;
  default: number;
  label: string;
  unit: string;
  /** Step of the editor's arrow keys; preset values themselves are snapped to 1/10000. */
  step: number;
  scale?: Scale;
}

export interface IntField {
  kind: "int";
  min: number;
  max: number;
  default: number;
  label: string;
  unit: string;
}

export interface EnumField {
  kind: "enum";
  values: readonly string[];
  default: string;
  label: string;
}

export interface BoolField {
  kind: "bool";
  default: boolean;
  label: string;
}

export interface StringField {
  kind: "string";
  maxLength: number;
  default: string;
  label: string;
}

export interface ConstField {
  kind: "const";
  value: string | number;
}

export interface ObjectField {
  kind: "object";
  fields: Record<string, Field>;
}

export interface ArrayField {
  kind: "array";
  of: Field;
  minItems: number;
  maxItems: number;
  /** Number of default items when the key is missing (each item takes the item defaults). */
  defaultItems: number;
}

export type Field = NumberField | IntField | EnumField | BoolField | StringField | ConstField | ObjectField | ArrayField;

export const PRESET_FORMAT = "ronin-audio-preset";
export const PRESET_VERSION = 1;
/** Longest sound a preset may describe, in seconds (bounds render time and memory). */
export const MAX_SECONDS = 30;
export const MAX_VOICES = 3;

export const CATEGORIES = ["hit", "jump", "pickup", "laser", "explosion", "ui", "footstep", "ambience", "other"] as const;
export const WAVES = ["sine", "square", "saw", "triangle", "noise"] as const;
export const NOISES = ["white", "pink", "brown", "metal"] as const;
export const FILTERS = ["none", "lowpass", "highpass", "bandpass"] as const;
export const NORMALIZE_MODES = ["loudness", "peak", "none"] as const;

export type Category = (typeof CATEGORIES)[number];
export type Wave = (typeof WAVES)[number];
export type Noise = (typeof NOISES)[number];
export type FilterType = (typeof FILTERS)[number];
export type NormalizeMode = (typeof NORMALIZE_MODES)[number];

const num = (min: number, max: number, def: number, label: string, unit: string, step: number, scale: Scale = "linear"): NumberField => ({
  kind: "number",
  min,
  max,
  default: def,
  label,
  unit,
  step,
  scale,
});

export const VOICE_SCHEMA: ObjectField = {
  kind: "object",
  fields: {
    wave: { kind: "enum", values: WAVES, default: "square", label: "Wave" },
    noise: { kind: "enum", values: NOISES, default: "white", label: "Noise type" },
    freq: num(20, 20000, 440, "Frequency", "Hz", 1, "log"),
    duty: num(0.05, 0.95, 0.5, "Duty", "", 0.01),
    dutySweep: num(-4, 4, 0, "Duty sweep", "/s", 0.05),
    start: num(0, 10, 0, "Start", "s", 0.005),
    gain: num(-48, 6, 0, "Level", "dB", 0.5),
    env: {
      kind: "object",
      fields: {
        attack: num(0, 10, 0.005, "Attack", "s", 0.001, "log"),
        decay: num(0, 10, 0.15, "Decay", "s", 0.005, "log"),
        sustain: num(0, 1, 0.4, "Sustain", "", 0.01),
        sustainTime: num(0, 30, 0.05, "Hold", "s", 0.005, "log"),
        release: num(0, 10, 0.15, "Release", "s", 0.005, "log"),
        attackCurve: num(-1, 1, 0, "Attack curve", "", 0.05),
        decayCurve: num(-1, 1, 0.5, "Decay curve", "", 0.05),
        releaseCurve: num(-1, 1, 0.5, "Release curve", "", 0.05),
      },
    },
    slide: {
      kind: "object",
      fields: {
        semitones: num(-96, 96, 0, "Slide", "st", 0.5),
        time: num(0, 10, 0.2, "Slide time", "s", 0.005, "log"),
        curve: num(-1, 1, 0, "Slide curve", "", 0.05),
      },
    },
    vibrato: {
      kind: "object",
      fields: {
        depth: num(0, 12, 0, "Vibrato depth", "st", 0.05),
        rate: num(0, 40, 6, "Vibrato rate", "Hz", 0.1),
        delay: num(0, 10, 0, "Vibrato delay", "s", 0.005),
      },
    },
    arp: {
      kind: "object",
      fields: {
        steps: { kind: "array", of: num(-48, 48, 0, "Step", "st", 1), minItems: 0, maxItems: 16, defaultItems: 0 },
        stepTime: num(0.005, 2, 0.08, "Step time", "s", 0.005, "log"),
        loop: { kind: "bool", default: false, label: "Loop steps" },
      },
    },
    filter: {
      kind: "object",
      fields: {
        type: { kind: "enum", values: FILTERS, default: "none", label: "Filter" },
        cutoff: num(20, 20000, 4000, "Cutoff", "Hz", 1, "log"),
        resonance: num(0, 1, 0.2, "Resonance", "", 0.01),
        sweep: num(-8, 8, 0, "Cutoff sweep", "oct/s", 0.05),
        envAmount: num(-8, 8, 0, "Envelope to cutoff", "oct", 0.05),
      },
    },
  },
};

export const PRESET_SCHEMA: ObjectField = {
  kind: "object",
  fields: {
    format: { kind: "const", value: PRESET_FORMAT },
    version: { kind: "const", value: PRESET_VERSION },
    name: { kind: "string", maxLength: 64, default: "Untitled", label: "Name" },
    category: { kind: "enum", values: CATEGORIES, default: "other", label: "Category" },
    seed: { kind: "int", min: 0, max: 4294967295, default: 1, label: "Seed", unit: "" },
    voices: { kind: "array", of: VOICE_SCHEMA, minItems: 1, maxItems: MAX_VOICES, defaultItems: 1 },
    fx: {
      kind: "object",
      fields: {
        distortion: {
          kind: "object",
          fields: {
            drive: num(0, 36, 0, "Drive", "dB", 0.5),
            mix: num(0, 1, 0, "Mix", "", 0.01),
          },
        },
        crush: {
          kind: "object",
          fields: {
            bits: { kind: "int", min: 2, max: 16, default: 16, label: "Bits", unit: "bit" },
            downsample: { kind: "int", min: 1, max: 32, default: 1, label: "Downsample", unit: "x" },
          },
        },
        delay: {
          kind: "object",
          fields: {
            time: num(0.01, 1, 0.12, "Time", "s", 0.005),
            feedback: num(0, 0.9, 0.3, "Feedback", "", 0.01),
            mix: num(0, 1, 0, "Mix", "", 0.01),
          },
        },
      },
    },
    master: {
      kind: "object",
      fields: {
        gain: num(-48, 12, 0, "Gain", "dB", 0.5),
        normalize: { kind: "enum", values: NORMALIZE_MODES, default: "loudness", label: "Normalise" },
        target: num(-40, 0, -18, "Target", "LUFS/dBFS", 0.5),
        ceiling: num(-24, 0, -1, "Ceiling", "dBFS", 0.5),
        loop: { kind: "bool", default: false, label: "Loop" },
        crossfade: num(0.001, 5, 0.25, "Crossfade", "s", 0.01),
      },
    },
  },
};
