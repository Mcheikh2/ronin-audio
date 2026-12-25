/**
 * Seeded preset generators ("randomise") and variations ("mutate").
 *
 * The rules are this project's own sound-design choices per category. They draw from the seeded Rng and
 * use dmath for log-uniform ranges, so a category and a seed give the same preset in Node and in every
 * browser; the generated preset's seed (its noise seed) is the generator seed.
 */
import { exp2, log2, snap } from "./dmath.ts";
import { clonePreset, fieldAt, parsePreset, type Preset } from "./preset.ts";
import { Rng } from "./prng.ts";
import { CATEGORIES, PRESET_FORMAT, PRESET_VERSION, VOICE_SCHEMA, type Category, type Field, type NumberField } from "./schema.ts";

type Raw = Record<string, unknown>;

/** Categories the generator knows ("other" has no rules of its own). */
export const GENERATOR_CATEGORIES = CATEGORIES.filter((c) => c !== "other") as Exclude<Category, "other">[];

class Draw {
  readonly rng: Rng;
  constructor(seed: number, stream: number) {
    this.rng = new Rng(seed, stream);
  }
  r(lo: number, hi: number): number {
    return this.rng.range(lo, hi);
  }
  /** Log-uniform between lo and hi (both > 0). */
  logr(lo: number, hi: number): number {
    return lo * exp2(this.rng.next() * log2(hi / lo));
  }
  int(lo: number, hi: number): number {
    return this.rng.int(lo, hi);
  }
  chance(p: number): boolean {
    return this.rng.chance(p);
  }
  pick<T>(items: readonly T[]): T {
    return this.rng.pick(items);
  }
}

const titled = (c: string): string => (c === "ui" ? "UI" : c.charAt(0).toUpperCase() + c.slice(1));

function laser(d: Draw): Raw {
  const wave = d.pick(["square", "square", "saw", "saw", "sine", "triangle"]);
  const freq = d.logr(700, 2600);
  const v1: Raw = {
    wave,
    freq,
    duty: d.r(0.15, 0.5),
    dutySweep: d.chance(0.4) ? d.r(-1.5, 1.5) : 0,
    env: { attack: d.r(0, 0.004), decay: d.r(0.04, 0.18), sustain: d.r(0.15, 0.55), sustainTime: d.r(0.02, 0.14), release: d.r(0.05, 0.22), decayCurve: d.r(0.2, 0.9), releaseCurve: d.r(0.2, 0.8) },
    slide: { semitones: -d.r(10, 36), time: d.r(0.06, 0.32), curve: d.r(0, 0.8) },
  };
  if (d.chance(0.3)) v1.vibrato = { depth: d.r(0.2, 1.5), rate: d.r(12, 32), delay: 0 };
  if (d.chance(0.4)) v1.filter = { type: "lowpass", cutoff: d.logr(2500, 9000), resonance: d.r(0.1, 0.5), sweep: -d.r(0, 2) };
  const voices: Raw[] = [v1];
  if (d.chance(0.35)) voices.push({ ...v1, freq: freq * d.r(0.497, 0.503), gain: -d.r(4, 10) });
  const fx: Raw = {};
  if (d.chance(0.35)) fx.delay = { time: d.r(0.04, 0.11), feedback: d.r(0.15, 0.4), mix: d.r(0.12, 0.3) };
  if (d.chance(0.2)) fx.distortion = { drive: d.r(3, 12), mix: d.r(0.2, 0.5) };
  if (d.chance(0.2)) fx.crush = { bits: d.int(5, 10), downsample: d.int(1, 3) };
  return { voices, fx };
}

function jump(d: Draw): Raw {
  const freq = d.logr(160, 420);
  const v1: Raw = {
    wave: d.pick(["square", "square", "square", "triangle", "triangle", "sine"]),
    freq,
    duty: d.r(0.25, 0.5),
    env: { attack: d.r(0, 0.006), decay: d.r(0.08, 0.22), sustain: d.r(0.2, 0.5), sustainTime: d.r(0.02, 0.1), release: d.r(0.05, 0.15) },
    slide: { semitones: d.r(5, 14), time: d.r(0.08, 0.24), curve: d.r(0.3, 0.9) },
  };
  if (d.chance(0.3)) v1.filter = { type: "lowpass", cutoff: d.logr(1800, 6000), resonance: d.r(0, 0.3) };
  const voices: Raw[] = [v1];
  if (d.chance(0.3)) voices.push({ ...v1, wave: "triangle", freq: freq * 2, gain: -d.r(8, 14) });
  return { voices };
}

const ARPS: number[][] = [[0, 7], [0, 5], [0, 12], [0, 4, 7], [0, 7, 12], [0, 5, 12], [0, 4, 7, 12]];

function pickup(d: Draw): Raw {
  const steps = d.pick(ARPS);
  const stepTime = d.r(0.035, 0.085);
  const freq = d.logr(650, 1500);
  const v1: Raw = {
    wave: d.pick(["square", "square", "sine", "triangle"]),
    freq,
    duty: d.r(0.25, 0.5),
    arp: { steps, stepTime },
    env: { attack: d.r(0, 0.003), decay: d.r(0.03, 0.08), sustain: d.r(0.35, 0.7), sustainTime: steps.length * stepTime * d.r(0.6, 1), release: d.r(0.06, 0.2) },
  };
  const voices: Raw[] = [v1];
  if (d.chance(0.4)) voices.push({ ...v1, wave: "sine", freq: freq * 2, gain: -d.r(6, 12) });
  const fx: Raw = {};
  if (d.chance(0.3)) fx.delay = { time: d.r(0.06, 0.14), feedback: d.r(0.1, 0.3), mix: d.r(0.1, 0.25) };
  return { voices, fx };
}

function hit(d: Draw): Raw {
  const noise: Raw = {
    wave: "noise",
    noise: "white",
    freq: d.logr(3000, 16000),
    env: { attack: 0, decay: d.r(0.03, 0.1), sustain: 0, sustainTime: 0, release: d.r(0.02, 0.06) },
    filter: { type: "lowpass", cutoff: d.logr(1500, 6000), resonance: d.r(0, 0.3), sweep: -d.r(1, 4) },
  };
  const thump: Raw = {
    wave: d.pick(["sine", "triangle"]),
    freq: d.logr(70, 180),
    slide: { semitones: -d.r(8, 20), time: d.r(0.04, 0.12), curve: 0.5 },
    env: { attack: 0, decay: d.r(0.05, 0.14), sustain: 0, sustainTime: 0, release: d.r(0.03, 0.08) },
    gain: -d.r(0, 3),
  };
  const fx: Raw = {};
  if (d.chance(0.4)) fx.distortion = { drive: d.r(4, 14), mix: d.r(0.2, 0.6) };
  return { voices: [noise, thump], fx };
}

function explosion(d: Draw): Raw {
  const body: Raw = {
    wave: "noise",
    noise: d.pick(["white", "brown"]),
    freq: d.logr(600, 3000),
    env: { attack: d.r(0, 0.01), decay: d.r(0.3, 0.9), sustain: d.r(0.15, 0.4), sustainTime: d.r(0.1, 0.5), release: d.r(0.4, 1) },
    filter: { type: "lowpass", cutoff: d.logr(700, 2500), resonance: d.r(0, 0.25), envAmount: d.r(1, 2.5), sweep: -d.r(0.5, 1.5) },
  };
  const rumble: Raw = {
    wave: d.pick(["sine", "triangle"]),
    freq: d.logr(40, 80),
    slide: { semitones: -d.r(5, 12), time: d.r(0.3, 0.8), curve: 0.4 },
    env: { attack: 0.002, decay: d.r(0.3, 0.7), sustain: d.r(0.2, 0.4), sustainTime: d.r(0.1, 0.3), release: d.r(0.4, 0.9) },
    gain: -d.r(0, 4),
  };
  const voices: Raw[] = [body, rumble];
  if (d.chance(0.4)) {
    voices.push({
      wave: "noise",
      noise: "white",
      freq: d.logr(4000, 12000),
      env: { attack: 0, decay: d.r(0.05, 0.15), sustain: 0, sustainTime: 0, release: d.r(0.05, 0.12) },
      filter: { type: "highpass", cutoff: d.logr(1500, 4000), resonance: 0.1 },
      gain: -d.r(6, 12),
    });
  }
  const fx: Raw = { distortion: { drive: d.r(6, 18), mix: d.r(0.3, 0.7) } };
  if (d.chance(0.3)) fx.crush = { bits: d.int(6, 10), downsample: d.int(1, 4) };
  return { voices, fx };
}

function ui(d: Draw): Raw {
  const freq = d.logr(900, 3200);
  const env = { attack: 0, decay: d.r(0.008, 0.04), sustain: 0, sustainTime: 0, release: d.r(0.01, 0.03) };
  const v1: Raw = { wave: d.pick(["sine", "triangle", "square"]), freq, duty: 0.5, env };
  if (d.chance(0.3)) v1.filter = { type: "highpass", cutoff: d.logr(300, 1200), resonance: 0.1 };
  const voices: Raw[] = [v1];
  if (d.chance(0.5)) {
    const interval = d.pick([3, 5, 7, 12]);
    voices.push({ ...v1, start: d.r(0.03, 0.07), freq: freq * exp2(interval / 12), gain: -d.r(0, 4) });
  }
  return { voices };
}

function footstep(d: Draw): Raw {
  const voices: Raw[] = [
    {
      wave: "noise",
      noise: d.pick(["white", "pink"]),
      freq: d.logr(6000, 20000),
      env: { attack: d.r(0.001, 0.004), decay: d.r(0.025, 0.07), sustain: 0, sustainTime: 0, release: d.r(0.02, 0.05) },
      filter: { type: "bandpass", cutoff: d.logr(350, 1400), resonance: d.r(0.1, 0.45) },
    },
    {
      wave: "sine",
      freq: d.logr(55, 110),
      slide: { semitones: -d.r(2, 6), time: 0.05, curve: 0.3 },
      env: { attack: 0.002, decay: d.r(0.03, 0.06), sustain: 0, sustainTime: 0, release: 0.02 },
      gain: -d.r(2, 8),
    },
  ];
  if (d.chance(0.5)) {
    voices.push({
      wave: "noise",
      noise: "white",
      freq: 20000,
      start: d.r(0.015, 0.035),
      env: { attack: 0.002, decay: d.r(0.02, 0.05), sustain: 0, sustainTime: 0, release: 0.02 },
      filter: { type: "highpass", cutoff: d.logr(2500, 6000), resonance: 0.1 },
      gain: -d.r(8, 14),
    });
  }
  return { voices };
}

function ambience(d: Draw): Raw {
  // No attack or release ramp: the loop crossfade joins the ends, and ramps there would make the level
  // dip once per loop.
  const hold = d.r(3.5, 6);
  const long = { attack: 0, decay: 0.001, sustain: 1, sustainTime: hold, release: 0, attackCurve: 0, releaseCurve: 0 };
  const voices: Raw[] = [
    {
      wave: "noise",
      noise: d.pick(["pink", "brown"]),
      freq: 20000,
      env: long,
      filter: { type: "lowpass", cutoff: d.logr(300, 2500), resonance: d.r(0.05, 0.4) },
    },
    {
      wave: d.pick(["sine", "triangle"]),
      freq: d.logr(45, 110),
      vibrato: { depth: d.r(0.03, 0.2), rate: d.r(0.1, 0.6), delay: 0 },
      env: long,
      gain: -d.r(6, 14),
    },
  ];
  if (d.chance(0.4)) {
    voices.push({
      wave: "noise",
      noise: "metal",
      freq: d.logr(60, 240),
      env: long,
      filter: { type: "lowpass", cutoff: d.logr(400, 1500), resonance: 0.1 },
      gain: -d.r(14, 22),
    });
  }
  return { voices, master: { loop: true, crossfade: d.r(0.4, 1) } };
}

const RULES: Record<Exclude<Category, "other">, (d: Draw) => Raw> = { laser, jump, pickup, hit, explosion, ui, footstep, ambience };

/** A new preset of the given category from a seed (0 to 2^32 - 1). */
export function generatePreset(category: Exclude<Category, "other">, seed: number): Preset {
  const rule = RULES[category];
  if (!rule) throw new RangeError(`no generator for category "${category}"`);
  const s = seed >>> 0;
  const body = rule(new Draw(s, 1000 + GENERATOR_CATEGORIES.indexOf(category)));
  const raw = { format: PRESET_FORMAT, version: PRESET_VERSION, name: `${titled(category)} ${s}`, category, seed: s, ...body };
  const parsed = parsePreset(raw);
  if (!parsed.ok) throw new Error(`generator for ${category} made an invalid preset: ${parsed.errors.join("; ")}`);
  return parsed.preset;
}

function mutateObject(obj: Raw, schema: Record<string, Field>, d: Draw, amount: number): void {
  for (const [key, field] of Object.entries(schema)) {
    const value = obj[key];
    if (field.kind === "object" && value && typeof value === "object") {
      mutateObject(value as Raw, field.fields, d, amount);
    } else if (field.kind === "number" && typeof value === "number") {
      if (value === 0 && field.min === 0) continue; // leave switched-off stages off
      obj[key] = mutateNumber(value, field, d, amount);
    }
  }
}

function numberField(path: string[]): NumberField {
  const field = fieldAt(path);
  if (!field || field.kind !== "number") throw new Error(`schema has no number at ${path.join(".")}`);
  return field;
}

function mutateNumber(value: number, field: NumberField, d: Draw, amount: number): number {
  const u = d.r(-1, 1);
  let v: number;
  if (field.scale === "log" && value > 0) {
    v = value * exp2(u * amount * 2);
  } else {
    v = value + u * amount * (field.max - field.min) * 0.5;
  }
  if (v < field.min) v = field.min;
  if (v > field.max) v = field.max;
  return snap(v);
}

/**
 * A variation of a preset: every active number moves by up to `amount` of its range (log-scaled for
 * frequencies and times), and the noise seed changes. Switches, waves and arpeggio steps stay.
 */
export function mutatePreset(preset: Preset, seed: number, amount = 0.15): Preset {
  const d = new Draw(seed >>> 0, 2000);
  const copy = clonePreset(preset) as unknown as Raw;
  const voices = copy.voices as Raw[];
  for (const v of voices) mutateObject(v, VOICE_SCHEMA.fields, d, amount);
  // Effects: only the character of a stage that is switched on (drive, feedback) moves.
  const p = copy as unknown as Preset;
  if (p.fx.distortion.mix > 0) {
    p.fx.distortion.drive = mutateNumber(p.fx.distortion.drive, numberField(["fx", "distortion", "drive"]), d, amount);
  }
  if (p.fx.delay.mix > 0) {
    p.fx.delay.feedback = mutateNumber(p.fx.delay.feedback, numberField(["fx", "delay", "feedback"]), d, amount);
  }
  copy.seed = d.rng.nextU32();
  const parsed = parsePreset(copy);
  if (parsed.ok) return parsed.preset;
  // A variation that breaks a limit (for example the 30 s length) falls back to a new noise seed only.
  const fallback = clonePreset(preset);
  fallback.seed = copy.seed as number;
  return fallback;
}
