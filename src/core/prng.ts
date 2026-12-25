/**
 * Seeded random numbers that every runtime reproduces exactly.
 *
 * Generator: xoshiro128** (David Blackman and Sebastiano Vigna, 2018; the reference C code is public
 * domain). Seeding: each state word is the "lowbias32" integer hash (Chris Wellons, public domain) of
 * the seed plus a multiple of the golden-ratio constant. Written here from the published algorithms.
 *
 * Only 32-bit integer operations are used: Math.imul and >>> 0 in JavaScript; masked 64-bit integer
 * arithmetic in GDScript (godot/addons/ronin_audio/rprng.gd), where every intermediate product stays
 * below 2^63.
 */

const GOLDEN = 0x9e3779b9;

/** lowbias32 integer hash: a well-mixed 32-bit output for a 32-bit input. */
export function hash32(input: number): number {
  let x = input >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d) >>> 0;
  x ^= x >>> 15;
  x = Math.imul(x, 0x846ca68b) >>> 0;
  x ^= x >>> 16;
  return x >>> 0;
}

function rotl(x: number, k: number): number {
  return ((x << k) | (x >>> (32 - k))) >>> 0;
}

export class Rng {
  private s0: number;
  private s1: number;
  private s2: number;
  private s3: number;

  /**
   * @param seed   any integer in [0, 2^32)
   * @param stream independent streams from one seed (voice index, generator purpose, ...), [0, 2^28)
   */
  constructor(seed: number, stream = 0) {
    const base = seed >>> 0;
    this.s0 = hash32((base + Math.imul(stream * 4 + 1, GOLDEN)) >>> 0);
    this.s1 = hash32((base + Math.imul(stream * 4 + 2, GOLDEN)) >>> 0);
    this.s2 = hash32((base + Math.imul(stream * 4 + 3, GOLDEN)) >>> 0);
    this.s3 = hash32((base + Math.imul(stream * 4 + 4, GOLDEN)) >>> 0);
    if ((this.s0 | this.s1 | this.s2 | this.s3) === 0) this.s0 = 1;
  }

  /** Next 32-bit unsigned integer. */
  nextU32(): number {
    const result = Math.imul(rotl(Math.imul(this.s1, 5) >>> 0, 7), 9) >>> 0;
    const t = (this.s1 << 9) >>> 0;
    this.s2 = (this.s2 ^ this.s0) >>> 0;
    this.s3 = (this.s3 ^ this.s1) >>> 0;
    this.s1 = (this.s1 ^ this.s2) >>> 0;
    this.s0 = (this.s0 ^ this.s3) >>> 0;
    this.s2 = (this.s2 ^ t) >>> 0;
    this.s3 = rotl(this.s3, 11);
    return result;
  }

  /** Uniform in [0, 1), multiples of 2^-32 (exact division by a power of two). */
  next(): number {
    return this.nextU32() / 4294967296;
  }

  /** Uniform in [lo, hi). */
  range(lo: number, hi: number): number {
    return lo + (hi - lo) * this.next();
  }

  /** Integer in [lo, hi] inclusive. */
  int(lo: number, hi: number): number {
    return lo + Math.floor(this.next() * (hi - lo + 1));
  }

  /** true with probability p. */
  chance(p: number): boolean {
    return this.next() < p;
  }

  pick<T>(items: readonly T[]): T {
    if (items.length === 0) throw new Error("pick from an empty list");
    return items[Math.floor(this.next() * items.length)]!;
  }
}
