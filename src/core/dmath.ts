/**
 * Deterministic math for the render path.
 *
 * IEEE-754 defines +, -, *, /, sqrt and floor exactly, so every JavaScript engine and every C runtime
 * agrees on them bit for bit. Library functions such as Math.sin, Math.exp, Math.pow and Math.log are
 * approximations that may differ between engines, versions and C libraries. The render path therefore
 * uses only the functions in this file, which are built from the exact operations above.
 *
 * godot/addons/ronin_audio/rmath.gd mirrors this file operation by operation (same constants, same
 * evaluation order), which is what makes the GDScript runtime produce the same bits.
 */

// Constants are written as an integer mantissa over a power of two. Both numbers are exactly
// representable, so the quotient is exact, and no decimal-to-binary parsing is involved.
/** 2 * pi */
export const TWO_PI = 884279719003555 / 140737488355328; // / 2^47
/** ln 2 */
export const LN2 = 6243314768165359 / 9007199254740992; // / 2^53
/** log2(e) = 1 / ln 2 */
export const LOG2E = 3248660424278399 / 2251799813685248; // / 2^51
/** log2(10) */
export const LOG2_10 = 7480317065143153 / 2251799813685248; // / 2^51

/** sqrt is correctly rounded in IEEE-754, so this is the same double everywhere. */
export const SQRT2 = Math.sqrt(2);
/** Multiply decibels by this to get a base-2 exponent: 10^(dB/20) = 2^(dB * DB_TO_LOG2). */
export const DB_TO_LOG2 = LOG2_10 / 20;
/** Multiply a base-2 logarithm by this to get decibels of amplitude. */
export const LOG2_TO_DB = 20 / LOG2_10;

// Taylor coefficients of sin(u), u in [-pi/2, pi/2], through u^17 (truncation error below 5e-14).
const S3 = -1 / 6;
const S5 = 1 / 120;
const S7 = -1 / 5040;
const S9 = 1 / 362880;
const S11 = -1 / 39916800;
const S13 = 1 / 6227020800;
const S15 = -1 / 1307674368000;
const S17 = 1 / 355687428096000;

// Taylor coefficients of e^y, |y| <= ln(2)/2, through y^11 (truncation error below 7e-15).
const E2 = 1 / 2;
const E3 = 1 / 6;
const E4 = 1 / 24;
const E5 = 1 / 120;
const E6 = 1 / 720;
const E7 = 1 / 5040;
const E8 = 1 / 40320;
const E9 = 1 / 362880;
const E10 = 1 / 3628800;
const E11 = 1 / 39916800;

// atanh(z) = z + z^3/3 + ... through z^17, |z| <= 0.1716 (truncation error below 2e-16).
const L3 = 1 / 3;
const L5 = 1 / 5;
const L7 = 1 / 7;
const L9 = 1 / 9;
const L11 = 1 / 11;
const L13 = 1 / 13;
const L15 = 1 / 15;
const L17 = 1 / 17;

/** exp2 clamps its argument to this range, which keeps every power of two exact. */
export const EXP2_LIMIT = 64;

/** POW2[n + 64] = 2^n for n in [-64, 64], built by exact doubling and halving. */
const POW2 = new Float64Array(2 * EXP2_LIMIT + 1);
{
  POW2[EXP2_LIMIT] = 1;
  for (let n = 1; n <= EXP2_LIMIT; n++) {
    POW2[EXP2_LIMIT + n] = POW2[EXP2_LIMIT + n - 1]! * 2;
    POW2[EXP2_LIMIT - n] = POW2[EXP2_LIMIT - n + 1]! * 0.5;
  }
}

/** 2^n for an integer n in [-64, 64]; exact. */
export function pow2Int(n: number): number {
  return POW2[n + EXP2_LIMIT]!;
}

/** sin(2 * pi * x) for any finite x (x is a phase in cycles). */
export function sin2pi(x: number): number {
  const p = x - Math.floor(x);
  let t: number;
  if (p < 0.25) {
    t = p;
  } else if (p < 0.75) {
    t = 0.5 - p;
  } else {
    t = p - 1;
  }
  const u = t * TWO_PI;
  const u2 = u * u;
  return u * (1 + u2 * (S3 + u2 * (S5 + u2 * (S7 + u2 * (S9 + u2 * (S11 + u2 * (S13 + u2 * (S15 + u2 * S17))))))));
}

/** cos(2 * pi * x). */
export function cos2pi(x: number): number {
  return sin2pi(x + 0.25);
}

/** tan(pi * x) for x in [0, 0.49]. */
export function tanPi(x: number): number {
  const h = x * 0.5;
  return sin2pi(h) / cos2pi(h);
}

/** 2^x, with x clamped to [-64, 64]. Relative error below 1e-14. */
export function exp2(x: number): number {
  let v = x;
  if (v > EXP2_LIMIT) v = EXP2_LIMIT;
  if (v < -EXP2_LIMIT) v = -EXP2_LIMIT;
  const n = Math.floor(v + 0.5);
  const f = v - n;
  const y = f * LN2;
  const p = 1 + y * (1 + y * (E2 + y * (E3 + y * (E4 + y * (E5 + y * (E6 + y * (E7 + y * (E8 + y * (E9 + y * (E10 + y * E11))))))))));
  return p * POW2[n + EXP2_LIMIT]!;
}

/**
 * log2(x) for a finite x > 0. Callers check x > 0 first; for x <= 0 this returns -Infinity.
 * Absolute error below 1e-15 for normal numbers.
 */
export function log2(x: number): number {
  if (!(x > 0)) return -Infinity;
  let e = 0;
  let m = x;
  while (m >= 2) {
    m = m * 0.5;
    e = e + 1;
  }
  while (m < 1) {
    m = m * 2;
    e = e - 1;
  }
  if (m > SQRT2) {
    m = m * 0.5;
    e = e + 1;
  }
  const z = (m - 1) / (m + 1);
  const z2 = z * z;
  const s = z * (1 + z2 * (L3 + z2 * (L5 + z2 * (L7 + z2 * (L9 + z2 * (L11 + z2 * (L13 + z2 * (L15 + z2 * L17))))))));
  return e + 2 * s * LOG2E;
}

/** 10^(db / 20). */
export function dbToGain(db: number): number {
  return exp2(db * DB_TO_LOG2);
}

/** 20 * log10(g) for g > 0; -Infinity for g <= 0. */
export function gainToDb(g: number): number {
  if (!(g > 0)) return -Infinity;
  return log2(g) * LOG2_TO_DB;
}

/** Seconds to a whole number of samples, rounding half up. */
export function secondsToSamples(seconds: number, sampleRate: number): number {
  return Math.floor(seconds * sampleRate + 0.5);
}

/** Every preset number is snapped to this grid on load, in every runtime. */
export const GRID = 10000;

/** Snap to the 1/10000 grid (round half up). Makes one-ulp differences between JSON parsers vanish. */
export function snap(x: number): number {
  return Math.floor(x * GRID + 0.5) / GRID;
}

/** 3t^2 - 2t^3 on [0, 1]. */
export function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

/**
 * Curved ramp from 0 to 1 over t in [0, 1]: t * r / (1 + (r - 1) * t), with r = 2^(4c) for a curve c
 * in [-1, 1]. c > 0 starts fast and ends slow (like an RC charge); c < 0 starts slow; c = 0 is linear.
 * The slope is r at t = 0 and 1/r at t = 1. Pure arithmetic: no NaN for any t in [0, 1].
 */
export function curveRatio(c: number): number {
  return exp2(c * 4);
}

export function curve(t: number, r: number): number {
  return (t * r) / (1 + (r - 1) * t);
}

/** Pade-style soft clipper, x(27 + x^2) / (27 + 9x^2), exact +-1 beyond +-3; continuous at +-3. */
export function softClip(x: number): number {
  if (x <= -3) return -1;
  if (x >= 3) return 1;
  const x2 = x * x;
  return (x * (27 + x2)) / (27 + 9 * x2);
}
