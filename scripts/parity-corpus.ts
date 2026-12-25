/**
 * Writes a corpus of presets the bundled set does not cover, for the parity test:
 *
 *   node scripts/parity-corpus.ts [out-dir]          (default scratch/parity-corpus)
 *   node scripts/parity.ts --presets scratch/parity-corpus --rates 8000,22050,44100,48000,96000,192000 --summary
 *
 * gen/   the generator, 8 categories x seeds 1001 to 1004
 * mut/   every third bundled preset (19 of 56), mutated at amount 1
 * rand/  40 presets drawn uniformly from the schema ranges (log-uniform for log fields), at most 3 s
 * edge/  hand-made extremes: full resonance, fast sweeps, metallic noise, 2-bit crusher, long delay, ceilings
 * loud/  presets whose loudness gain lifts quiet blocks over the absolute gate, so normalisation measures
 *        again (the quiet sine of tests/unit/quality.test.ts, a mutated ambience, five random presets)
 *
 * Added by the independent review (2026-12-25), which used this corpus to check parity beyond the bundled
 * presets. Seeded, so every run writes the same files. Math.exp and Math.log are V8's own software
 * implementations, so the drawn values are the same on every machine that runs Node.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  generatePreset,
  GENERATOR_CATEGORIES,
  mutatePreset,
  parsePreset,
  parsePresetText,
  PRESET_FORMAT,
  PRESET_SCHEMA,
  PRESET_VERSION,
  presetSeconds,
  presetToJson,
  Rng,
  type Field,
  type Preset,
} from "../src/core/index.ts";

type Raw = Record<string, unknown>;

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function draw(field: Field, rng: Rng): unknown {
  switch (field.kind) {
    case "number": {
      if (field.scale === "log" && field.min > 0) return field.min * Math.exp(rng.next() * Math.log(field.max / field.min));
      if (field.scale === "log") {
        // Times: mostly short, sometimes zero, rarely long.
        if (rng.next() < 0.1) return 0;
        return 0.0005 * Math.exp(rng.next() * Math.log(field.max / 0.0005));
      }
      return field.min + (field.max - field.min) * rng.next();
    }
    case "int":
      return rng.int(field.min, Math.min(field.max, field.min + 0x7fffffff));
    case "enum":
      return rng.pick(field.values);
    case "bool":
      return rng.chance(0.5);
    case "string":
      return "Corpus " + rng.nextU32();
    case "const":
      return field.value;
    case "object": {
      const out: Raw = {};
      for (const [k, sub] of Object.entries(field.fields)) out[k] = draw(sub, rng);
      return out;
    }
    case "array": {
      const n = rng.int(field.minItems, field.maxItems);
      const out: unknown[] = [];
      for (let i = 0; i < n; i++) out.push(draw(field.of, rng));
      return out;
    }
  }
}

/** A preset drawn from the schema ranges, its times halved until it lasts at most maxSeconds. */
export function randomPreset(seed: number, maxSeconds: number): Preset {
  const rng = new Rng(seed, 77);
  const raw = draw(PRESET_SCHEMA, rng) as Raw;
  raw.format = PRESET_FORMAT;
  raw.version = PRESET_VERSION;
  raw.seed = rng.nextU32();
  for (let attempt = 0; attempt < 60; attempt++) {
    const parsed = parsePreset(raw);
    if (parsed.ok && presetSeconds(parsed.preset) <= maxSeconds) return parsed.preset;
    for (const v of raw.voices as Raw[]) {
      v.start = (v.start as number) * 0.5;
      const env = v.env as Raw;
      for (const k of ["attack", "decay", "sustainTime", "release"]) env[k] = (env[k] as number) * 0.5;
    }
    const delay = (raw.fx as Raw).delay as Raw;
    delay.feedback = (delay.feedback as number) * 0.8;
    delay.time = Math.max(0.01, (delay.time as number) * 0.7);
  }
  const parsed = parsePreset(raw);
  if (!parsed.ok) throw new Error(`seed ${seed}: no valid preset: ${parsed.errors.join("; ")}`);
  return parsed.preset;
}

function preset(o: Raw): Preset {
  const r = parsePreset({ format: PRESET_FORMAT, version: PRESET_VERSION, ...o });
  if (!r.ok) throw new Error(r.errors.join("; "));
  return r.preset;
}

function bundled(): string[] {
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const f of readdirSync(d).sort()) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (f.endsWith(".json")) out.push(p);
    }
  };
  walk(join(root, "presets"));
  return out;
}

function readPreset(file: string): Preset {
  const r = parsePresetText(readFileSync(file, "utf8"));
  if (!r.ok) throw new Error(`${file}: ${r.errors.join("; ")}`);
  return r.preset;
}

export function corpus(): Record<string, Preset> {
  const out: Record<string, Preset> = {};
  for (const c of GENERATOR_CATEGORIES) for (let s = 1001; s <= 1004; s++) out[`gen/${c}-${s}`] = generatePreset(c, s);
  bundled()
    .filter((_, i) => i % 3 === 0)
    .forEach((f, i) => (out[`mut/m${i}`] = mutatePreset(readPreset(f), 500 + i, 1)));
  for (let s = 1; s <= 40; s++) out[`rand/r${s}`] = randomPreset(9000 + s, 3);

  const env = { attack: 0, decay: 0.05, sustain: 0.7, sustainTime: 0.3, release: 0.1 };
  const edges: Record<string, Raw> = {
    "reso-sweep-up": { voices: [{ wave: "saw", freq: 110, env, filter: { type: "lowpass", cutoff: 20, resonance: 1, sweep: 8, envAmount: 8 } }] },
    "reso-sweep-down-hp": { voices: [{ wave: "square", duty: 0.05, dutySweep: 4, freq: 20000, env, filter: { type: "highpass", cutoff: 20000, resonance: 1, sweep: -8, envAmount: -8 } }] },
    "bandpass-noise-metal": { voices: [{ wave: "noise", noise: "metal", freq: 20, env, filter: { type: "bandpass", cutoff: 1000, resonance: 1, sweep: 3 } }] },
    "brown-pink-white": { voices: [{ wave: "noise", noise: "brown", freq: 20000, env }, { wave: "noise", noise: "pink", freq: 7000, env, gain: -6 }, { wave: "noise", noise: "white", freq: 333.3333, env, gain: 6 }] },
    "slide-96-vib-12": { voices: [{ wave: "triangle", freq: 20, env, slide: { semitones: 96, time: 0.01, curve: -1 }, vibrato: { depth: 12, rate: 40, delay: 0 } }] },
    "slide-down-96": { voices: [{ wave: "sine", freq: 20000, env, slide: { semitones: -96, time: 10, curve: 1 } }] },
    "arp-16-wide": { voices: [{ wave: "saw", freq: 440, env: { ...env, sustainTime: 1 }, arp: { steps: [48, -48, 0, 12, -12, 24, -24, 36, -36, 7, -7, 5, -5, 1, -1, 0], stepTime: 0.005, loop: true } }] },
    "crush-2bit-down32": { voices: [{ wave: "sine", freq: 300, env }], fx: { crush: { bits: 2, downsample: 32 } } },
    "distort-36db": { voices: [{ wave: "triangle", freq: 80, env }], fx: { distortion: { drive: 36, mix: 1 } } },
    "delay-long-tail": { voices: [{ wave: "square", freq: 600, env: { attack: 0, decay: 0.02, sustain: 0, sustainTime: 0, release: 0.01 } }], fx: { delay: { time: 0.3, feedback: 0.9, mix: 1 } } },
    "peak-norm-0db": { voices: [{ wave: "saw", freq: 50, env }], master: { normalize: "peak", target: 0, ceiling: 0 } },
    "no-norm-plus12": { voices: [{ wave: "square", freq: 1000, env, gain: 6 }], master: { normalize: "none", gain: 12, ceiling: -24 } },
    "no-norm-quiet": { voices: [{ wave: "sine", freq: 1000, env, gain: -48 }], master: { normalize: "none", gain: -48, ceiling: 0 } },
    "loop-short-xfade-5s": { voices: [{ wave: "noise", noise: "pink", freq: 20000, env: { attack: 0, decay: 0.001, sustain: 1, sustainTime: 0.2, release: 0 } }], master: { loop: true, crossfade: 5 } },
    "loop-late-start": { voices: [{ wave: "sine", freq: 220, start: 0.5, env: { attack: 0, decay: 0.001, sustain: 1, sustainTime: 0.5, release: 0 } }, { wave: "noise", noise: "metal", freq: 4000, env: { attack: 0.2, decay: 0.1, sustain: 0.5, sustainTime: 0.3, release: 0.2 } }], master: { loop: true, crossfade: 0.1 } },
    "seed-max": { seed: 4294967295, voices: [{ wave: "noise", noise: "white", freq: 9000, env }, { wave: "noise", noise: "metal", freq: 50, env }, { wave: "noise", noise: "pink", freq: 20, env }] },
    "seed-zero": { seed: 0, voices: [{ wave: "noise", noise: "metal", freq: 20000, env, filter: { type: "lowpass", cutoff: 500, resonance: 0.9 } }] },
    "all-curves": { voices: [{ wave: "saw", freq: 220, env: { attack: 0.2, decay: 0.2, sustain: 0.3, sustainTime: 0.2, release: 0.3, attackCurve: -1, decayCurve: 1, releaseCurve: -1 }, filter: { type: "lowpass", cutoff: 300, resonance: 0.5, envAmount: 6 } }] },
    "duty-sweep-neg": { voices: [{ wave: "square", duty: 0.95, dutySweep: -4, freq: 3000, env: { ...env, sustainTime: 0.6 } }] },
    "vib-delay": { voices: [{ wave: "sine", freq: 880, env: { ...env, sustainTime: 0.8 }, vibrato: { depth: 3, rate: 7.3, delay: 0.25 } }] },
  };
  for (const [name, o] of Object.entries(edges)) out[`edge/${name}`] = preset(o);

  out["loud/quiet-sine"] = preset({
    voices: [{ wave: "sine", freq: 440, gain: -30, env: { attack: 0.01, decay: 0.1, sustain: 0.5, sustainTime: 0.3, release: 0.2 } }],
    master: { gain: -30 },
  });
  out["loud/electric-field-m7"] = mutatePreset(readPreset(join(root, "presets/ambience/electric-field.json")), 7, 1);
  for (const s of [43, 72, 308, 310, 369]) out[`loud/random-${s}`] = randomPreset(s, 6);
  return out;
}

/** Written into the output folder, so a later run replaces only a folder this script made. */
const MARKER = ".parity-corpus";

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const outDir = resolve(process.argv[2] ?? join(root, "scratch", "parity-corpus"));
  if (existsSync(outDir) && readdirSync(outDir).length > 0) {
    if (!existsSync(join(outDir, MARKER))) {
      console.error(`${outDir} is not empty and was not written by this script: choose another folder`);
      process.exit(2);
    }
    rmSync(outDir, { recursive: true, force: true });
  }
  const presets = corpus();
  for (const [name, p] of Object.entries(presets)) {
    mkdirSync(dirname(join(outDir, name)), { recursive: true });
    writeFileSync(join(outDir, name + ".json"), presetToJson(p));
  }
  writeFileSync(join(outDir, MARKER), "Written by scripts/parity-corpus.ts; the script replaces this folder on its next run.\n");
  console.log(`${Object.keys(presets).length} presets written to ${outDir}`);
}
