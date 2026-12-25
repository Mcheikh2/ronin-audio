/**
 * The deterministic renderer: a normalised preset in, mono float64 samples out.
 *
 * Signal flow: up to three voices (oscillator -> 2-pole filter -> envelope -> level) are summed, then
 * distortion -> bit crusher -> feedback delay -> master gain -> DC blocker -> start/end fades (or a loop
 * crossfade) -> normalisation (loudness or peak) under a sample-peak ceiling.
 *
 * Only dmath.ts functions and IEEE-exact operations are used. godot/addons/ronin_audio/rrender.gd is a
 * line-by-line port: change one, change the other, and run the parity test (npm run parity).
 */
import {
  curve,
  curveRatio,
  dbToGain,
  exp2,
  LOG2_10,
  secondsToSamples,
  sin2pi,
  smoothstep,
  softClip,
  tanPi,
  TWO_PI,
  pow2Int,
} from "./dmath.ts";
import { gatedLoudness, loudnessBlocks, ungatedLoudness } from "./loudness.ts";
import { delayRepeats, type Preset, type Voice } from "./preset.ts";
import { MAX_SECONDS } from "./schema.ts";
import { Rng } from "./prng.ts";

/** Pitch, duty and filter coefficients are updated every CONTROL_BLOCK samples. */
export const CONTROL_BLOCK = 32;
export const MIN_SAMPLE_RATE = 8000;
export const MAX_SAMPLE_RATE = 192000;
const MIN_ATTACK_SECONDS = 0.0005;
const MIN_DECAY_SECONDS = 0.001;
const MIN_RELEASE_SECONDS = 0.001;
const DC_CUTOFF_HZ = 15;
const FADE_IN_SECONDS = 0.001;
const FADE_OUT_SECONDS = 0.005;

// Pink noise: a three-pole approximation after Paul Kellet's published "economy" pinking filter
// (public domain), with coefficients as exact integer ratios.
const PINK_A0 = 99765 / 100000;
const PINK_B0 = 990460 / 10000000;
const PINK_A1 = 963 / 1000;
const PINK_B1 = 2965164 / 10000000;
const PINK_A2 = 57 / 100;
const PINK_B2 = 10526913 / 10000000;
const PINK_D = 1848 / 10000;
const PINK_GAIN = 1 / 4;
const BROWN_IN = 2 / 100;
const BROWN_DIV = 102 / 100;
const BROWN_GAIN = 7 / 2;

export interface RenderResult {
  samples: Float64Array;
  sampleRate: number;
  /** Loop points in samples (start inclusive, end exclusive) when the preset loops. */
  loop: { start: number; end: number } | null;
  /** Linear gain applied by normalisation and the ceiling. */
  normGain: number;
}

export function checkSampleRate(sampleRate: number): void {
  if (!Number.isInteger(sampleRate) || sampleRate < MIN_SAMPLE_RATE || sampleRate > MAX_SAMPLE_RATE) {
    throw new RangeError(`sample rate must be a whole number from ${MIN_SAMPLE_RATE} to ${MAX_SAMPLE_RATE}, got ${sampleRate}`);
  }
}

interface Segments {
  start: number;
  attack: number;
  decay: number;
  hold: number;
  release: number;
}

function segments(v: Voice, fs: number): Segments {
  let attack = secondsToSamples(v.env.attack, fs);
  const minAttack = secondsToSamples(MIN_ATTACK_SECONDS, fs);
  if (attack < minAttack) attack = minAttack;
  let decay = secondsToSamples(v.env.decay, fs);
  const minDecay = secondsToSamples(MIN_DECAY_SECONDS, fs);
  if (decay < minDecay) decay = minDecay;
  let release = secondsToSamples(v.env.release, fs);
  const minRelease = secondsToSamples(MIN_RELEASE_SECONDS, fs);
  if (release < minRelease) release = minRelease;
  return {
    start: secondsToSamples(v.start, fs),
    attack,
    decay,
    hold: secondsToSamples(v.env.sustainTime, fs),
    release,
  };
}

/** Length in samples of the whole render before any loop crossfade. */
export function renderLength(p: Preset, fs: number): number {
  let longest = 0;
  for (const v of p.voices) {
    const s = segments(v, fs);
    const end = s.start + s.attack + s.decay + s.hold + s.release;
    if (end > longest) longest = end;
  }
  if (!p.master.loop) {
    const repeats = delayRepeats(p.fx.delay.mix, p.fx.delay.feedback);
    if (repeats > 0) {
      let d = secondsToSamples(p.fx.delay.time, fs);
      if (d < 1) d = 1;
      longest = longest + repeats * d;
    }
  }
  const limit = (MAX_SECONDS + 1) * fs;
  if (longest > limit) longest = limit;
  return longest;
}

function blep(t: number, dt: number): number {
  if (t < dt) {
    const x = t / dt;
    return x + x - x * x - 1;
  }
  if (t > 1 - dt) {
    const x = (t - 1) / dt;
    return x * x + x + x + 1;
  }
  return 0;
}

function renderVoice(v: Voice, index: number, seed: number, fs: number, out: Float64Array): void {
  const seg = segments(v, fs);
  const length = seg.attack + seg.decay + seg.hold + seg.release;
  const sustain = v.env.sustain;
  const rA = curveRatio(v.env.attackCurve);
  const rD = curveRatio(v.env.decayCurve);
  const rR = curveRatio(v.env.releaseCurve);
  const level = dbToGain(v.gain);

  const wave = v.wave;
  const isNoise = wave === "noise";
  const maxFreq = isNoise ? fs : fs * 0.45;
  const slideSt = v.slide.semitones;
  const slideTime = v.slide.time;
  const rS = curveRatio(v.slide.curve);
  const vibDepth = v.vibrato.depth;
  const vibRate = v.vibrato.rate;
  const vibDelay = v.vibrato.delay;
  const steps = v.arp.steps;
  const stepCount = steps.length;
  let stepLen = secondsToSamples(v.arp.stepTime, fs);
  if (stepLen < 1) stepLen = 1;
  const arpLoop = v.arp.loop;

  const ftype = v.filter.type;
  const hasFilter = ftype !== "none";
  const cutoff = v.filter.cutoff;
  const sweep = v.filter.sweep;
  const envAmount = v.filter.envAmount;
  const q = 0.5 * exp2(v.filter.resonance * (LOG2_10 + 2));
  const k = 1 / q;
  const maxCutoff = fs * 0.45;

  const rng = new Rng(seed, index + 1);
  const noiseType = v.noise;

  const envAt = (i: number): number => {
    if (i < seg.attack) return curve(i / seg.attack, rA);
    let j = i - seg.attack;
    if (j < seg.decay) return 1 - (1 - sustain) * curve(j / seg.decay, rD);
    j = j - seg.decay;
    if (j < seg.hold) return sustain;
    j = j - seg.hold;
    if (j < seg.release) return sustain * (1 - curve(j / seg.release, rR));
    return 0;
  };

  const increment = (i: number): number => {
    const t = i / fs;
    let st = 0;
    if (slideTime > 0 && slideSt !== 0) {
      let u = t / slideTime;
      if (u > 1) u = 1;
      st = st + slideSt * curve(u, rS);
    }
    if (stepCount > 0) {
      let s = Math.floor(i / stepLen);
      if (arpLoop) {
        s = s % stepCount;
      } else if (s > stepCount - 1) {
        s = stepCount - 1;
      }
      st = st + steps[s]!;
    }
    if (vibDepth > 0 && vibRate > 0 && t > vibDelay) {
      st = st + vibDepth * sin2pi(vibRate * (t - vibDelay));
    }
    let f = v.freq * exp2(st / 12);
    if (f > maxFreq) f = maxFreq;
    return f / fs;
  };

  // Noise state.
  let lfsr = (rng.nextU32() >>> 17) | 1;
  const draw = (): number => {
    if (noiseType === "metal") {
      const bit = (lfsr ^ (lfsr >> 6)) & 1;
      lfsr = (lfsr >> 1) | (bit << 14);
      return (lfsr & 1) === 1 ? 1 : -1;
    }
    return 2 * rng.next() - 1;
  };
  let held = isNoise ? draw() : 0;
  let pink0 = 0;
  let pink1 = 0;
  let pink2 = 0;
  let brown = 0;

  // Filter state (Simper's trapezoidal state-variable form of the 2-pole filter).
  let ic1 = 0;
  let ic2 = 0;
  let a1 = 0;
  let a2 = 0;
  let a3 = 0;

  let phase = 0;
  let dt = 0;
  let ddt = 0;
  let duty = v.duty;
  const offset = seg.start;

  for (let i = 0; i < length; i++) {
    if (i % CONTROL_BLOCK === 0) {
      const d0 = increment(i);
      const d1 = increment(i + CONTROL_BLOCK);
      dt = d0;
      ddt = (d1 - d0) / CONTROL_BLOCK;
      if (wave === "square") {
        duty = v.duty + v.dutySweep * (i / fs);
        if (duty < 0.05) duty = 0.05;
        if (duty > 0.95) duty = 0.95;
      }
      if (hasFilter) {
        let fc = cutoff * exp2(sweep * (i / fs) + envAmount * envAt(i));
        if (fc < 20) fc = 20;
        if (fc > maxCutoff) fc = maxCutoff;
        const g = tanPi(fc / fs);
        a1 = 1 / (1 + g * (g + k));
        a2 = g * a1;
        a3 = g * a2;
      }
    }

    let y: number;
    if (wave === "sine") {
      y = sin2pi(phase);
    } else if (wave === "triangle") {
      if (phase < 0.25) {
        y = 4 * phase;
      } else if (phase < 0.75) {
        y = 2 - 4 * phase;
      } else {
        y = 4 * phase - 4;
      }
    } else if (wave === "saw") {
      y = 2 * phase - 1 - blep(phase, dt);
    } else if (wave === "square") {
      let t2 = phase - duty;
      if (t2 < 0) t2 = t2 + 1;
      y = (phase < duty ? 1 : -1) + blep(phase, dt) - blep(t2, dt) - (2 * duty - 1);
    } else {
      if (noiseType === "pink") {
        pink0 = PINK_A0 * pink0 + held * PINK_B0;
        pink1 = PINK_A1 * pink1 + held * PINK_B1;
        pink2 = PINK_A2 * pink2 + held * PINK_B2;
        y = (pink0 + pink1 + pink2 + held * PINK_D) * PINK_GAIN;
      } else if (noiseType === "brown") {
        brown = (brown + BROWN_IN * held) / BROWN_DIV;
        y = brown * BROWN_GAIN;
      } else {
        y = held;
      }
    }

    phase = phase + dt;
    if (phase >= 1) {
      phase = phase - 1;
      if (isNoise) held = draw();
    }
    dt = dt + ddt;

    if (hasFilter) {
      const v3 = y - ic2;
      const v1 = a1 * ic1 + a2 * v3;
      const v2 = ic2 + a2 * ic1 + a3 * v3;
      ic1 = 2 * v1 - ic1;
      ic2 = 2 * v2 - ic2;
      if (ftype === "lowpass") {
        y = v2;
      } else if (ftype === "highpass") {
        y = y - k * v1 - v2;
      } else {
        y = k * v1;
      }
    }

    const at = offset + i;
    if (at < out.length) out[at] = out[at]! + y * envAt(i) * level;
  }
}

function applyDistortion(x: Float64Array, driveDb: number, mix: number): void {
  if (!(mix > 0)) return;
  const drive = dbToGain(driveDb);
  const makeup = 1 / softClip(drive);
  const dry = 1 - mix;
  for (let i = 0; i < x.length; i++) {
    const s = x[i]!;
    x[i] = s * dry + softClip(s * drive) * makeup * mix;
  }
}

function applyCrush(x: Float64Array, bits: number, downsample: number): void {
  if (bits >= 16 && downsample <= 1) return;
  const levels = pow2Int(bits - 1);
  let held = 0;
  for (let i = 0; i < x.length; i++) {
    if (i % downsample === 0) held = x[i]!;
    let s = held;
    if (bits < 16) s = Math.floor(s * levels + 0.5) / levels;
    x[i] = s;
  }
}

function applyDelay(x: Float64Array, time: number, feedback: number, mix: number, fs: number): void {
  if (!(mix > 0)) return;
  let d = secondsToSamples(time, fs);
  if (d < 1) d = 1;
  const buf = new Float64Array(d);
  let idx = 0;
  for (let i = 0; i < x.length; i++) {
    const echo = buf[idx]!;
    const s = x[i]!;
    buf[idx] = s + feedback * echo;
    x[i] = s + mix * echo;
    idx = idx + 1;
    if (idx === d) idx = 0;
  }
}

function applyGain(x: Float64Array, g: number): void {
  for (let i = 0; i < x.length; i++) x[i] = x[i]! * g;
}

function dcBlock(x: Float64Array, fs: number): void {
  const r = 1 - (TWO_PI * DC_CUTOFF_HZ) / fs;
  let xPrev = 0;
  let yPrev = 0;
  for (let i = 0; i < x.length; i++) {
    const s = x[i]!;
    const y = s - xPrev + r * yPrev;
    xPrev = s;
    yPrev = y;
    x[i] = y;
  }
}

function fades(x: Float64Array, fs: number): void {
  const n = x.length;
  let fin = secondsToSamples(FADE_IN_SECONDS, fs);
  let fout = secondsToSamples(FADE_OUT_SECONDS, fs);
  const quarter = Math.floor(n / 4);
  if (fin > quarter) fin = quarter;
  if (fout > quarter) fout = quarter;
  for (let i = 0; i < fin; i++) x[i] = x[i]! * smoothstep(i / fin);
  for (let i = 0; i < fout; i++) x[n - 1 - i] = x[n - 1 - i]! * smoothstep(i / fout);
  if (n > 0) {
    x[0] = 0;
    x[n - 1] = 0;
  }
}

/** Equal-power crossfade of the last `fade` samples into the start; returns the loop body. */
function loopCrossfade(x: Float64Array, fade: number): Float64Array {
  const n = x.length - fade;
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = x[i]!;
  for (let i = 0; i < fade; i++) {
    const t = i / fade;
    const fadeIn = sin2pi(0.25 * t);
    const fadeOut = sin2pi(0.25 * (1 - t));
    out[i] = x[i]! * fadeIn + x[n + i]! * fadeOut;
  }
  return out;
}

function peakOf(x: Float64Array): number {
  let peak = 0;
  for (let i = 0; i < x.length; i++) {
    const a = x[i]! < 0 ? -x[i]! : x[i]!;
    if (a > peak) peak = a;
  }
  return peak;
}

/** Loudness normalisation stops correcting its gain once the result is this close to the target, in dB. */
const LOUDNESS_TOLERANCE_DB = 1 / 100;
/** Measurements of the gated loudness at a candidate gain, at most (the first one checks the estimate). */
const LOUDNESS_PASSES = 4;

/**
 * The gain that brings the gated loudness of the blocks to the target, or 1 for digital silence.
 *
 * The first estimate assumes the same blocks pass the gates once the gain is applied. The absolute gate
 * (-70 LUFS) does not move with the gain, so the quiet blocks of a tail can enter or leave the measure,
 * and a sound measured at -60 LUFS could land a dB or two off target after the gain. Up to three
 * corrections measure the blocks again at the new gain; the gain that came closest wins. A sound whose
 * gated blocks do not change keeps its first gain exactly (every bundled preset does). A sound that is
 * entirely below the absolute gate at its own level starts from the mean of all its blocks, so it is
 * normalised too instead of being left near silence.
 */
function loudnessGain(blocks: Float64Array, target: number): number {
  let lufs = gatedLoudness(blocks, 1);
  if (!(lufs > -Infinity)) lufs = ungatedLoudness(blocks);
  if (!(lufs > -Infinity)) return 1;
  let gain = dbToGain(target - lufs);
  let best = gain;
  let bestError = Infinity;
  for (let pass = 0; pass < LOUDNESS_PASSES; pass++) {
    const after = gatedLoudness(blocks, gain * gain);
    if (!(after > -Infinity)) break;
    const error = Math.abs(target - after);
    if (error < bestError) {
      best = gain;
      bestError = error;
    }
    if (error <= LOUDNESS_TOLERANCE_DB) break;
    gain = gain * dbToGain(target - after);
  }
  return best;
}

/** Render a normalised preset (from parsePreset) at the given sample rate. */
export function render(p: Preset, sampleRate: number): RenderResult {
  checkSampleRate(sampleRate);
  const fs = sampleRate;
  const total = renderLength(p, fs);
  let x: Float64Array = new Float64Array(total);
  for (let i = 0; i < p.voices.length; i++) renderVoice(p.voices[i]!, i, p.seed, fs, x);

  applyDistortion(x, p.fx.distortion.drive, p.fx.distortion.mix);
  applyCrush(x, p.fx.crush.bits, p.fx.crush.downsample);
  if (!p.master.loop) applyDelay(x, p.fx.delay.time, p.fx.delay.feedback, p.fx.delay.mix, fs);
  if (p.master.gain !== 0) applyGain(x, dbToGain(p.master.gain));
  dcBlock(x, fs);

  let loop: RenderResult["loop"] = null;
  if (p.master.loop) {
    let fade = secondsToSamples(p.master.crossfade, fs);
    const half = Math.floor(total / 2);
    if (fade > half) fade = half;
    if (fade < 1) fade = 1;
    x = loopCrossfade(x, fade);
    loop = { start: 0, end: x.length };
  } else {
    fades(x, fs);
  }

  const peak = peakOf(x);
  let gain = 1;
  if (peak > 0) {
    if (p.master.normalize === "peak") {
      gain = dbToGain(p.master.target) / peak;
    } else if (p.master.normalize === "loudness") {
      gain = loudnessGain(loudnessBlocks(x, fs), p.master.target);
    }
    const ceiling = dbToGain(p.master.ceiling);
    if (peak * gain > ceiling) gain = ceiling / peak;
    if (gain !== 1) applyGain(x, gain);
  }
  return { samples: x, sampleRate: fs, loop, normGain: gain };
}
