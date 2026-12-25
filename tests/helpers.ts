/** Shared test helpers. Test output goes to .scratch/ inside the project (git-ignored) and is removed. */
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { fft, parsePreset, PRESET_FORMAT, PRESET_VERSION, type Preset } from "../src/core/index.ts";

export const ROOT = fileURLToPath(new URL("..", import.meta.url));
export const PRESETS_DIR = join(ROOT, "presets");

/** A fresh, empty folder under .scratch/ for one test file; remove it with the returned function. */
export function scratchDir(name: string): { dir: string; cleanup: () => void } {
  const dir = join(ROOT, ".scratch", `${name}-${process.pid}`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

/** Every preset file under presets/, as [relative path, text]. */
export function presetFiles(): [string, string][] {
  const out: [string, string][] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir).sort()) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith(".json")) out.push([relative(PRESETS_DIR, p).replace(/\\/g, "/"), readFileSync(p, "utf8")]);
    }
  };
  walk(PRESETS_DIR);
  return out;
}

/** Parse a preset object (format and version added), failing the test on errors. */
export function preset(value: Record<string, unknown>): Preset {
  const result = parsePreset({ format: PRESET_FORMAT, version: PRESET_VERSION, ...value });
  if (!result.ok) throw new Error("test preset is invalid: " + result.errors.join("; "));
  return result.preset;
}

/** A single steady voice with no normalisation: for measuring oscillators and filters. */
export function steadyVoice(voice: Record<string, unknown>, seconds = 1): Preset {
  return preset({
    voices: [
      {
        env: { attack: 0.001, decay: 0.001, sustain: 1, sustainTime: seconds, release: 0.001 },
        ...voice,
      },
    ],
    master: { normalize: "none", ceiling: 0 },
  });
}

/** Magnitude spectrum of x[from, from + size) with a Hann window (size a power of two). */
export function magnitudes(x: Float64Array, from: number, size: number): Float64Array {
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  for (let i = 0; i < size; i++) re[i] = x[from + i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
  fft(re, im);
  const mag = new Float64Array(size / 2);
  for (let i = 0; i < size / 2; i++) mag[i] = Math.hypot(re[i]!, im[i]!);
  return mag;
}

/** Energy of a spectrum between two frequencies. */
export function bandEnergy(mag: Float64Array, sampleRate: number, lo: number, hi: number): number {
  const binHz = sampleRate / (mag.length * 2);
  let e = 0;
  for (let b = Math.ceil(lo / binHz); b <= Math.floor(hi / binHz) && b < mag.length; b++) e += mag[b]! * mag[b]!;
  return e;
}

/** Frequency of the strongest bin, refined by parabolic interpolation. */
export function peakFrequency(mag: Float64Array, sampleRate: number): number {
  let best = 1;
  for (let b = 2; b < mag.length - 1; b++) if (mag[b]! > mag[best]!) best = b;
  const [a, m, c] = [Math.log(mag[best - 1]!), Math.log(mag[best]!), Math.log(mag[best + 1]!)];
  const shift = (0.5 * (a - c)) / (a - 2 * m + c);
  return ((best + shift) * sampleRate) / (mag.length * 2);
}

export function rms(x: Float64Array, from = 0, to = x.length): number {
  let s = 0;
  for (let i = from; i < to; i++) s += x[i]! * x[i]!;
  return Math.sqrt(s / Math.max(1, to - from));
}

export const db = (ratio: number): number => 20 * Math.log10(ratio);

/** SHA-256-free bit fingerprint for exact comparisons in messages: first index where two arrays differ. */
export function firstDifference(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length) return Math.min(a.length, b.length);
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return i;
  return -1;
}

/**
 * Level of a loop around its seam, in dB RMS over 50 ms windows: the windows inside the crossfade (the
 * start of the loop) against the windows of the rest of the loop.
 */
export function seamLevels(x: Float64Array, rate: number, crossfadeSeconds: number): { fadeMin: number; fadeMax: number; restMin: number; restMax: number } {
  const w = Math.round(0.05 * rate);
  const fade = Math.min(Math.round(crossfadeSeconds * rate), Math.floor(x.length / 2));
  const fadeDb: number[] = [];
  const restDb: number[] = [];
  for (let i = 0; i + w <= x.length; i += w) {
    let sq = 0;
    for (let j = i; j < i + w; j++) sq += x[j]! * x[j]!;
    const db = 10 * Math.log10(sq / w + 1e-30);
    (i + w <= fade ? fadeDb : restDb).push(db);
  }
  return { fadeMin: Math.min(...fadeDb), fadeMax: Math.max(...fadeDb), restMin: Math.min(...restDb), restMax: Math.max(...restDb) };
}
