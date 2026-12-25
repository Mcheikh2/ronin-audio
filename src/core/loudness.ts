/**
 * Loudness in the style of ITU-R BS.1770-4 for one channel, built from the deterministic math only
 * (it sits in the render path: loudness normalisation must give the same bits in every runtime).
 *
 * K-weighting: a high shelf and a high pass, designed for any sample rate by the bilinear transform
 * from the analog parameters that reproduce the standard's 48 kHz coefficient table (the values used by
 * libebur128 and pyloudnorm; this file is an independent implementation). A test checks the 48 kHz
 * coefficients against the table in BS.1770-4.
 *
 * Gating: 400 ms blocks with a 100 ms step, absolute gate -70 LUFS, relative gate -10 LU.
 * Documented extension: a sound shorter than one block is measured as a single block over its whole
 * length (BS.1770 has no answer for it, and short sound effects are the common case here).
 */
import { dbToGain, exp2, log2, LOG2_10, secondsToSamples, tanPi } from "./dmath.ts";

// Analog design parameters, as exact binary fractions.
const SHELF_F0 = 924675233223881 / 549755813888; // 1681.974450955533 Hz, / 2^39
const SHELF_GAIN_DB = 9006847645147267 / 2251799813685248; // 3.999843853973347 dB, / 2^51
const SHELF_Q = 1592417066819035 / 2251799813685248; // 0.7071752369554196, / 2^51
const SHELF_VB_EXP = 9001196391567245 / 18014398509481984; // 0.4996667741545416, / 2^54
const HP_F0 = 335443149271215 / 8796093022208; // 38.13547087602444 Hz, / 2^43
const HP_Q = 1126636329427599 / 2251799813685248; // 0.5003270373238773, / 2^51

/** -0.691 dB, the BS.1770 offset. */
export const LUFS_OFFSET = -691 / 1000;

export interface Biquad {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

export function kWeighting(sampleRate: number): [Biquad, Biquad] {
  let K = tanPi(SHELF_F0 / sampleRate);
  const vh = dbToGain(SHELF_GAIN_DB);
  const vb = exp2(log2(vh) * SHELF_VB_EXP);
  let a0 = 1 + K / SHELF_Q + K * K;
  const shelf: Biquad = {
    b0: (vh + (vb * K) / SHELF_Q + K * K) / a0,
    b1: (2 * (K * K - vh)) / a0,
    b2: (vh - (vb * K) / SHELF_Q + K * K) / a0,
    a1: (2 * (K * K - 1)) / a0,
    a2: (1 - K / SHELF_Q + K * K) / a0,
  };
  K = tanPi(HP_F0 / sampleRate);
  a0 = 1 + K / HP_Q + K * K;
  const highpass: Biquad = {
    b0: 1,
    b1: -2,
    b2: 1,
    a1: (2 * (K * K - 1)) / a0,
    a2: (1 - K / HP_Q + K * K) / a0,
  };
  return [shelf, highpass];
}

/**
 * Squares of the K-weighted signal. Both stages are direct form I; the high pass takes the shelf's
 * output, so its input history is the shelf's output history.
 */
function kWeightedSquares(x: Float64Array, sampleRate: number): Float64Array {
  const [s, h] = kWeighting(sampleRate);
  const out = new Float64Array(x.length);
  let sx1 = 0;
  let sx2 = 0;
  let sy1 = 0;
  let sy2 = 0;
  let hy1 = 0;
  let hy2 = 0;
  for (let i = 0; i < x.length; i++) {
    const xi = x[i]!;
    const y = s.b0 * xi + s.b1 * sx1 + s.b2 * sx2 - s.a1 * sy1 - s.a2 * sy2;
    sx2 = sx1;
    sx1 = xi;
    const z = h.b0 * y + h.b1 * sy1 + h.b2 * sy2 - h.a1 * hy1 - h.a2 * hy2;
    sy2 = sy1;
    sy1 = y;
    hy2 = hy1;
    hy1 = z;
    out[i] = z * z;
  }
  return out;
}

/**
 * Mean squares of the K-weighted 400 ms blocks (100 ms step), or a single block over the whole sound
 * when it is shorter than one block. Empty for an empty signal.
 */
export function loudnessBlocks(x: Float64Array, sampleRate: number): Float64Array {
  const n = x.length;
  if (n === 0) return new Float64Array(0);
  const sq = kWeightedSquares(x, sampleRate);
  const step = secondsToSamples(0.1, sampleRate);
  const block = step * 4;
  if (n < block) {
    let sum = 0;
    for (let i = 0; i < n; i++) sum = sum + sq[i]!;
    const whole = new Float64Array(1);
    whole[0] = sum / n;
    return whole;
  }
  const steps = Math.floor(n / step);
  const sub = new Float64Array(steps);
  for (let k = 0; k < steps; k++) {
    let sum = 0;
    const from = k * step;
    for (let i = from; i < from + step; i++) sum = sum + sq[i]!;
    sub[k] = sum;
  }
  const blocks = new Float64Array(steps - 3);
  for (let j = 0; j < steps - 3; j++) {
    blocks[j] = (sub[j]! + sub[j + 1]! + sub[j + 2]! + sub[j + 3]!) / block;
  }
  return blocks;
}

/**
 * Gated loudness in LUFS of blocks from loudnessBlocks, each multiplied by `power` (the square of a gain
 * the signal would get; 1 measures the signal as it is), or -Infinity when nothing passes the absolute
 * gate (silence).
 */
export function gatedLoudness(blocks: Float64Array, power: number): number {
  // Absolute gate as a mean-square threshold: 10^((-70 - LUFS_OFFSET) / 10).
  const absGate = exp2(((-70 - LUFS_OFFSET) / 10) * LOG2_10);
  let gatedSum = 0;
  let gatedCount = 0;
  for (let j = 0; j < blocks.length; j++) {
    const z = blocks[j]! * power;
    if (z > absGate) {
      gatedSum = gatedSum + z;
      gatedCount = gatedCount + 1;
    }
  }
  if (gatedCount === 0) return -Infinity;
  // Relative gate: 10 LU below the loudness of the absolute-gated blocks, i.e. a tenth of their mean square.
  const relGate = gatedSum / gatedCount / 10;
  let sum = 0;
  let count = 0;
  for (let j = 0; j < blocks.length; j++) {
    const z = blocks[j]! * power;
    if (z > absGate && z > relGate) {
      sum = sum + z;
      count = count + 1;
    }
  }
  if (count === 0) return -Infinity;
  return LUFS_OFFSET + (10 * log2(sum / count)) / LOG2_10;
}

/**
 * Loudness in LUFS of the mean of all blocks, without the gates, or -Infinity for digital silence.
 * Normalisation starts from it when nothing passes the absolute gate at the sound's own level.
 */
export function ungatedLoudness(blocks: Float64Array): number {
  let sum = 0;
  for (let j = 0; j < blocks.length; j++) sum = sum + blocks[j]!;
  if (!(sum > 0)) return -Infinity;
  return LUFS_OFFSET + (10 * log2(sum / blocks.length)) / LOG2_10;
}

/**
 * Loudness in LUFS of a mono signal, or -Infinity when nothing passes the absolute gate (silence).
 */
export function loudness(x: Float64Array, sampleRate: number): number {
  return gatedLoudness(loudnessBlocks(x, sampleRate), 1);
}
