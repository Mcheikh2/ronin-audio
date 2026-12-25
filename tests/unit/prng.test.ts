import assert from "node:assert/strict";
import { test } from "node:test";
import { hash32, Rng } from "../../src/core/index.ts";

// An independent reference written with BigInt, straight from the published algorithms
// (lowbias32 by Chris Wellons; xoshiro128** by Blackman and Vigna).
const M = 0xffffffffn;
function hashRef(input: bigint): bigint {
  let x = input & M;
  x ^= x >> 16n;
  x = (x * 0x7feb352dn) & M;
  x ^= x >> 15n;
  x = (x * 0x846ca68bn) & M;
  x ^= x >> 16n;
  return x;
}
const rotl = (x: bigint, k: number): bigint => ((x << BigInt(k)) | (x >> BigInt(32 - k))) & M;
class RefRng {
  s: bigint[];
  constructor(seed: number, stream: number) {
    this.s = [1, 2, 3, 4].map((i): bigint => hashRef((BigInt(seed) + ((BigInt(stream * 4 + i) * 0x9e3779b9n) & M)) & M));
    if (this.s.every((v): boolean => v === 0n)) this.s[0] = 1n;
  }
  next(): bigint {
    let [s0, s1, s2, s3] = this.s as [bigint, bigint, bigint, bigint];
    const result = (rotl((s1 * 5n) & M, 7) * 9n) & M;
    const t = (s1 << 9n) & M;
    s2 ^= s0;
    s3 ^= s1;
    s1 ^= s2;
    s0 ^= s3;
    s2 ^= t;
    s3 = rotl(s3, 11);
    this.s = [s0, s1, s2, s3];
    return result;
  }
}

test("hash32 matches the BigInt reference", () => {
  for (const x of [0, 1, 2, 3, 42, 0x7fffffff, 0x80000000, 0xffffffff, 123456789, 987654321]) {
    assert.equal(BigInt(hash32(x)), hashRef(BigInt(x)), `hash32(${x})`);
  }
  for (let i = 0; i < 2000; i++) {
    const x = (i * 2654435761) >>> 0;
    assert.equal(BigInt(hash32(x)), hashRef(BigInt(x)));
  }
});

test("xoshiro128** streams match the BigInt reference", () => {
  for (const seed of [0, 1, 42, 123456789, 4294967295]) {
    for (const stream of [0, 1, 2, 7, 1000]) {
      const a = new Rng(seed, stream);
      const b = new RefRng(seed, stream);
      for (let i = 0; i < 500; i++) assert.equal(BigInt(a.nextU32()), b.next(), `seed ${seed} stream ${stream} draw ${i}`);
    }
  }
});

test("next() is uniform on [0, 1) (chi-square over 16 buckets)", () => {
  const rng = new Rng(2026, 3);
  const buckets = new Array<number>(16).fill(0);
  const n = 160000;
  for (let i = 0; i < n; i++) {
    const v = rng.next();
    assert.ok(v >= 0 && v < 1);
    buckets[Math.floor(v * 16)]!++;
  }
  const expected = n / 16;
  const chi2 = buckets.reduce((s, c) => s + (c - expected) ** 2 / expected, 0);
  assert.ok(chi2 < 37.7, `chi-square ${chi2.toFixed(2)} (15 degrees of freedom, p = 0.001 bound 37.7)`);
});

test("int, chance and pick stay in range; streams differ", () => {
  const rng = new Rng(7);
  const seen = new Set<number>();
  for (let i = 0; i < 10000; i++) {
    const v = rng.int(3, 5);
    assert.ok(v >= 3 && v <= 5 && Number.isInteger(v));
    seen.add(v);
  }
  assert.deepEqual([...seen].sort(), [3, 4, 5]);
  let heads = 0;
  for (let i = 0; i < 10000; i++) if (rng.chance(0.25)) heads++;
  assert.ok(heads > 2300 && heads < 2700, `chance(0.25) gave ${heads} of 10000`);
  assert.throws(() => rng.pick([]));
  assert.equal(rng.pick(["only"]), "only");
  const a = new Rng(1, 0);
  const b = new Rng(1, 1);
  const sa = Array.from({ length: 8 }, () => a.nextU32());
  const sb = Array.from({ length: 8 }, () => b.nextU32());
  assert.notDeepEqual(sa, sb);
});
