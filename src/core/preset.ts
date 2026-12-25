/**
 * Preset types, validation, defaults and canonical JSON.
 *
 * parsePreset() walks PRESET_SCHEMA: every key is checked (unknown keys are errors, so typos are caught),
 * missing keys take their defaults, every number must be finite and in range and is then snapped to the
 * 1/10000 grid. The result is a complete, normalised preset that the renderer can trust.
 */
import { snap } from "./dmath.ts";
import {
  MAX_SECONDS,
  PRESET_FORMAT,
  PRESET_SCHEMA,
  PRESET_VERSION,
  type Category,
  type Field,
  type FilterType,
  type Noise,
  type NormalizeMode,
  type ObjectField,
  type Wave,
} from "./schema.ts";

export interface Envelope {
  attack: number;
  decay: number;
  sustain: number;
  sustainTime: number;
  release: number;
  attackCurve: number;
  decayCurve: number;
  releaseCurve: number;
}

export interface Voice {
  wave: Wave;
  noise: Noise;
  freq: number;
  duty: number;
  dutySweep: number;
  start: number;
  gain: number;
  env: Envelope;
  slide: { semitones: number; time: number; curve: number };
  vibrato: { depth: number; rate: number; delay: number };
  arp: { steps: number[]; stepTime: number; loop: boolean };
  filter: { type: FilterType; cutoff: number; resonance: number; sweep: number; envAmount: number };
}

export interface Fx {
  distortion: { drive: number; mix: number };
  crush: { bits: number; downsample: number };
  delay: { time: number; feedback: number; mix: number };
}

export interface Master {
  gain: number;
  normalize: NormalizeMode;
  target: number;
  ceiling: number;
  loop: boolean;
  crossfade: number;
}

export interface Preset {
  format: typeof PRESET_FORMAT;
  version: typeof PRESET_VERSION;
  name: string;
  category: Category;
  seed: number;
  voices: Voice[];
  fx: Fx;
  master: Master;
}

export type ParseResult = { ok: true; preset: Preset } | { ok: false; errors: string[] };

/** Largest preset text accepted, in bytes of UTF-8 (a full 3-voice preset is about 2 KiB). */
export const MAX_PRESET_BYTES = 64 * 1024;

/** C0 and C1 control characters, and bidirectional overrides that can disguise text in a terminal. */
// eslint-disable-next-line no-control-regex
const UNSAFE_TEXT = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/;

/**
 * A UTF-16 surrogate without its pair (JSON can spell one as "\ud800"): not a character in any encoding,
 * and Godot's JSON parser refuses it, so the TypeScript validator refuses it too.
 */
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

/**
 * Replace control and bidi characters with \u escapes, for echoing untrusted text to a terminal or log.
 * Text longer than maxLength characters (code points, as the Godot runtime counts them, so a surrogate
 * pair is never split) is cut there and marked with "...".
 */
export function safeText(text: string, maxLength = 200): string {
  // eslint-disable-next-line no-control-regex
  const escaped = text.replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
  if (escaped.length <= maxLength) return escaped;
  const chars = Array.from(escaped);
  return chars.length > maxLength ? chars.slice(0, maxLength).join("") + "..." : escaped;
}

function describe(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "an array";
  if (typeof value === "string") return `the text "${safeText(value, 40)}"`;
  if (typeof value === "number") return String(value);
  return `a ${typeof value}`;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function defaultFor(field: Field): unknown {
  switch (field.kind) {
    case "number":
    case "int":
    case "enum":
    case "bool":
    case "string":
      return field.default;
    case "const":
      return field.value;
    case "object": {
      const out: Record<string, unknown> = {};
      for (const [key, sub] of Object.entries(field.fields)) out[key] = defaultFor(sub);
      return out;
    }
    case "array": {
      const out: unknown[] = [];
      for (let i = 0; i < field.defaultItems; i++) out.push(defaultFor(field.of));
      return out;
    }
  }
}

function check(field: Field, value: unknown, path: string, errors: string[]): unknown {
  if (value === undefined) {
    // "format" and "version" identify the file: they are required. Everything else has a default.
    if (field.kind === "const") errors.push(`${path}: missing (expected ${JSON.stringify(field.value)})`);
    return defaultFor(field);
  }
  switch (field.kind) {
    case "number": {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        errors.push(`${path}: expected a number, got ${describe(value)}`);
        return field.default;
      }
      if (value < field.min || value > field.max) {
        errors.push(`${path}: ${value} is outside ${field.min} to ${field.max}`);
        return field.default;
      }
      return snap(value);
    }
    case "int": {
      if (typeof value !== "number" || !Number.isInteger(value)) {
        errors.push(`${path}: expected a whole number, got ${describe(value)}`);
        return field.default;
      }
      if (value < field.min || value > field.max) {
        errors.push(`${path}: ${value} is outside ${field.min} to ${field.max}`);
        return field.default;
      }
      return value;
    }
    case "enum": {
      if (typeof value !== "string" || !field.values.includes(value)) {
        errors.push(`${path}: expected one of ${field.values.join(", ")}, got ${describe(value)}`);
        return field.default;
      }
      return value;
    }
    case "bool": {
      if (typeof value !== "boolean") {
        errors.push(`${path}: expected true or false, got ${describe(value)}`);
        return field.default;
      }
      return value;
    }
    case "string": {
      if (typeof value !== "string") {
        errors.push(`${path}: expected text, got ${describe(value)}`);
        return field.default;
      }
      if ([...value].length > field.maxLength) {
        errors.push(`${path}: longer than ${field.maxLength} characters`);
        return field.default;
      }
      if (UNSAFE_TEXT.test(value)) {
        errors.push(`${path}: contains control or bidirectional-override characters`);
        return field.default;
      }
      if (LONE_SURROGATE.test(value)) {
        errors.push(`${path}: contains a lone UTF-16 surrogate`);
        return field.default;
      }
      return value;
    }
    case "const": {
      if (value !== field.value) {
        if (path === "version" && typeof value === "number" && Number.isInteger(value) && value > PRESET_VERSION) {
          errors.push(`version: this preset is version ${value}, newer than this renderer supports (${PRESET_VERSION}); update Ronin Audio`);
        } else {
          errors.push(`${path}: expected ${JSON.stringify(field.value)}, got ${describe(value)}`);
        }
      }
      return field.value;
    }
    case "object": {
      if (!isPlainObject(value)) {
        errors.push(`${path || "preset"}: expected an object, got ${describe(value)}`);
        return defaultFor(field);
      }
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(value)) {
        if (!Object.prototype.hasOwnProperty.call(field.fields, key)) {
          errors.push(`${path ? path + "." : ""}${safeText(key, 40)}: unknown key`);
        }
      }
      for (const [key, sub] of Object.entries(field.fields)) {
        out[key] = check(sub, value[key], path ? `${path}.${key}` : key, errors);
      }
      return out;
    }
    case "array": {
      if (!Array.isArray(value)) {
        errors.push(`${path}: expected a list, got ${describe(value)}`);
        return defaultFor(field);
      }
      if (value.length < field.minItems || value.length > field.maxItems) {
        errors.push(`${path}: needs ${field.minItems} to ${field.maxItems} items, got ${value.length}`);
        return defaultFor(field);
      }
      return value.map((item, i) => check(field.of, item, `${path}[${i}]`, errors));
    }
  }
}

/** Seconds of feedback-delay tail: echoes until the echo gain falls to 0.001 (at most 64 echoes). */
export function delayRepeats(mix: number, feedback: number): number {
  if (!(mix > 0)) return 0;
  let g = mix;
  let r = 0;
  while (g > 0.001 && r < 64) {
    g = g * feedback;
    r = r + 1;
  }
  return r;
}

/** Length of the described sound in seconds (before the renderer's minimum attack and release). */
export function presetSeconds(p: Preset): number {
  let longest = 0;
  for (const v of p.voices) {
    const e = v.env;
    const s = v.start + e.attack + e.decay + e.sustainTime + e.release;
    if (s > longest) longest = s;
  }
  if (p.master.loop) return longest;
  return longest + delayRepeats(p.fx.delay.mix, p.fx.delay.feedback) * p.fx.delay.time;
}

/** Validate and normalise a parsed JSON value. */
export function parsePreset(value: unknown): ParseResult {
  const errors: string[] = [];
  const preset = check(PRESET_SCHEMA, value, "", errors) as Preset;
  if (errors.length === 0) {
    const seconds = presetSeconds(preset);
    if (seconds > MAX_SECONDS) {
      errors.push(`preset: the sound would last ${seconds.toFixed(2)} s; the limit is ${MAX_SECONDS} s`);
    }
  }
  return errors.length > 0 ? { ok: false, errors } : { ok: true, preset };
}

/**
 * Parse preset text (JSON). Never throws. A leading byte order mark (Windows Notepad can save one) is
 * dropped first, as Godot's file and JSON functions do.
 */
export function parsePresetText(text: string): ParseResult {
  const json = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  if (new TextEncoder().encode(json).length > MAX_PRESET_BYTES) {
    return { ok: false, errors: [`preset: larger than ${MAX_PRESET_BYTES} bytes`] };
  }
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch (err) {
    return { ok: false, errors: [`preset: not valid JSON (${safeText(err instanceof Error ? err.message : String(err), 120)})`] };
  }
  return parsePreset(value);
}

/** A complete preset with every default filled in. */
export function defaultPreset(): Preset {
  const result = parsePreset({ format: PRESET_FORMAT, version: PRESET_VERSION });
  if (!result.ok) throw new Error("default preset is invalid: " + result.errors.join("; "));
  return result.preset;
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) out[key] = sortKeys(value[key]);
    return out;
  }
  return value;
}

/** Stable JSON of a normalised preset (sorted keys, no spaces): the input of the preset hash. */
export function canonicalJson(preset: Preset): string {
  return JSON.stringify(sortKeys(preset));
}

/** Readable JSON in schema order, for saving. */
export function presetToJson(preset: Preset): string {
  return JSON.stringify(preset, null, 2) + "\n";
}

/** Deep copy of a preset. */
export function clonePreset(preset: Preset): Preset {
  return JSON.parse(JSON.stringify(preset)) as Preset;
}

/** Path helpers used by the editor and the mutator. */
export function getAt(root: unknown, path: readonly (string | number)[]): unknown {
  let cur: unknown = root;
  for (const key of path) {
    if (cur === null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string | number, unknown>)[key];
  }
  return cur;
}

export function setAt(root: unknown, path: readonly (string | number)[], value: unknown): void {
  let cur: unknown = root;
  for (let i = 0; i < path.length - 1; i++) {
    cur = (cur as Record<string | number, unknown>)[path[i]!];
  }
  (cur as Record<string | number, unknown>)[path[path.length - 1]!] = value;
}

/** Look up the schema field at a path such as ["voices", 0, "env", "attack"]. */
export function fieldAt(path: readonly (string | number)[]): Field | undefined {
  let field: Field = PRESET_SCHEMA;
  for (const key of path) {
    if (field.kind === "object" && typeof key === "string") {
      const next: Field | undefined = (field as ObjectField).fields[key];
      if (!next) return undefined;
      field = next;
    } else if (field.kind === "array" && typeof key === "number") {
      field = field.of;
    } else {
      return undefined;
    }
  }
  return field;
}
