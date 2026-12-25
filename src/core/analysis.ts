/**
 * Measurements and views of rendered sound: level statistics, waveform columns, spectrum, spectrogram.
 * Not part of the render path (Math.* is allowed here), except loudness(), which is shared with it.
 */
import { loudness } from "./loudness.ts";

export interface SoundStats {
  samples: number;
  seconds: number;
  peak: number;
  peakDbfs: number;
  rms: number;
  rmsDbfs: number;
  /** Mean sample value. */
  dc: number;
  /** BS.1770-style loudness, LUFS (-Infinity for silence). */
  loudnessLufs: number;
  first: number;
  last: number;
  /** Largest sample-to-sample step in the first 2 ms and the last 5 ms (click detector). */
  maxStepStart: number;
  maxStepEnd: number;
  /** Samples at or beyond full scale. */
  clipped: number;
}

const toDb = (v: number): number => (v > 0 ? 20 * Math.log10(v) : -Infinity);

export function measure(x: Float64Array, sampleRate: number): SoundStats {
  const n = x.length;
  let peak = 0;
  let sum = 0;
  let sumSq = 0;
  let clipped = 0;
  for (let i = 0; i < n; i++) {
    const v = x[i]!;
    const a = Math.abs(v);
    if (a > peak) peak = a;
    if (a >= 1) clipped++;
    sum += v;
    sumSq += v * v;
  }
  const rms = n > 0 ? Math.sqrt(sumSq / n) : 0;
  const startSpan = Math.min(n, Math.round(sampleRate * 0.002));
  const endSpan = Math.min(n, Math.round(sampleRate * 0.005));
  let maxStepStart = 0;
  for (let i = 1; i < startSpan; i++) maxStepStart = Math.max(maxStepStart, Math.abs(x[i]! - x[i - 1]!));
  let maxStepEnd = 0;
  for (let i = Math.max(1, n - endSpan); i < n; i++) maxStepEnd = Math.max(maxStepEnd, Math.abs(x[i]! - x[i - 1]!));
  return {
    samples: n,
    seconds: n / sampleRate,
    peak,
    peakDbfs: toDb(peak),
    rms,
    rmsDbfs: toDb(rms),
    dc: n > 0 ? sum / n : 0,
    loudnessLufs: loudness(x, sampleRate),
    first: n > 0 ? x[0]! : 0,
    last: n > 0 ? x[n - 1]! : 0,
    maxStepStart,
    maxStepEnd,
    clipped,
  };
}

/** Minimum and maximum of each of `columns` equal slices: [min0, max0, min1, max1, ...]. */
export function waveformColumns(x: Float64Array, columns: number, from = 0, to = x.length): Float32Array {
  const out = new Float32Array(columns * 2);
  const span = Math.max(0, to - from);
  for (let c = 0; c < columns; c++) {
    const a = from + Math.floor((c * span) / columns);
    let b = from + Math.floor(((c + 1) * span) / columns);
    if (b <= a) b = Math.min(to, a + 1);
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = a; i < b; i++) {
      const v = x[i]!;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    if (lo === Infinity) {
      lo = 0;
      hi = 0;
    }
    out[2 * c] = lo;
    out[2 * c + 1] = hi;
  }
  return out;
}

/** In-place iterative radix-2 FFT; re and im have a power-of-two length. */
export function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  if (n !== im.length || (n & (n - 1)) !== 0) throw new RangeError("fft needs equal power-of-two lengths");
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]!;
      re[i] = re[j]!;
      re[j] = t;
      t = im[i]!;
      im[i] = im[j]!;
      im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wRe = Math.cos(ang);
    const wIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let curRe = 1;
      let curIm = 0;
      for (let k = 0; k < len / 2; k++) {
        const aRe = re[i + k]!;
        const aIm = im[i + k]!;
        const bRe = re[i + k + len / 2]! * curRe - im[i + k + len / 2]! * curIm;
        const bIm = re[i + k + len / 2]! * curIm + im[i + k + len / 2]! * curRe;
        re[i + k] = aRe + bRe;
        im[i + k] = aIm + bIm;
        re[i + k + len / 2] = aRe - bRe;
        im[i + k + len / 2] = aIm - bIm;
        const nRe = curRe * wRe - curIm * wIm;
        curIm = curRe * wIm + curIm * wRe;
        curRe = nRe;
      }
    }
  }
}

function hann(size: number): Float64Array {
  const w = new Float64Array(size);
  for (let i = 0; i < size; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1));
  return w;
}

/**
 * Average power spectrum in dB relative to a full-scale sine, Hann window, 50 % overlap.
 * Returns size / 2 + 1 bins; bin k is at k * sampleRate / size Hz.
 */
export function spectrum(x: Float64Array, size = 4096): Float64Array {
  const bins = size / 2 + 1;
  const acc = new Float64Array(bins);
  const w = hann(size);
  let wSum = 0;
  for (let i = 0; i < size; i++) wSum += w[i]!;
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  const hop = size / 2;
  let frames = 0;
  const last = Math.max(0, x.length - size);
  for (let start = 0; start <= last; start += hop) {
    re.fill(0);
    im.fill(0);
    for (let i = 0; i < size; i++) re[i] = (x[start + i] ?? 0) * w[i]!;
    fft(re, im);
    for (let k = 0; k < bins; k++) acc[k] = acc[k]! + re[k]! * re[k]! + im[k]! * im[k]!;
    frames++;
    if (x.length < size) break;
  }
  const out = new Float64Array(bins);
  const norm = (wSum / 2) * (wSum / 2);
  for (let k = 0; k < bins; k++) {
    const p = frames > 0 ? acc[k]! / frames / norm : 0;
    out[k] = p > 1e-20 ? 10 * Math.log10(p) : -200;
  }
  return out;
}

export interface Spectrogram {
  frames: number;
  bins: number;
  /** dB values, frame-major: data[frame * bins + bin]. */
  data: Float32Array;
}

/** Short-time spectrum: about `maxFrames` frames across the whole sound. */
export function spectrogram(x: Float64Array, size = 1024, maxFrames = 256): Spectrogram {
  const bins = size / 2 + 1;
  const hop = Math.max(1, Math.floor(Math.max(1, x.length - size) / Math.max(1, maxFrames - 1)));
  const frames = Math.max(1, Math.min(maxFrames, Math.floor(Math.max(0, x.length - size) / hop) + 1));
  const data = new Float32Array(frames * bins);
  const w = hann(size);
  let wSum = 0;
  for (let i = 0; i < size; i++) wSum += w[i]!;
  const norm = (wSum / 2) * (wSum / 2);
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  for (let f = 0; f < frames; f++) {
    const start = f * hop;
    for (let i = 0; i < size; i++) {
      re[i] = (x[start + i] ?? 0) * w[i]!;
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 0; k < bins; k++) {
      const p = (re[k]! * re[k]! + im[k]! * im[k]!) / norm;
      data[f * bins + k] = p > 1e-20 ? 10 * Math.log10(p) : -200;
    }
  }
  return { frames, bins, data };
}
