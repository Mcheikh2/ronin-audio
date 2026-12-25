import assert from "node:assert/strict";
import { test } from "node:test";
import { dmath } from "../../src/core/index.ts";

const {
  TWO_PI, LN2, LOG2E, LOG2_10, sin2pi, cos2pi, tanPi, exp2, log2, pow2Int, dbToGain, gainToDb,
  secondsToSamples, snap, smoothstep, curve, curveRatio, softClip,
} = dmath;

test("constants are the correctly rounded doubles", () => {
  assert.equal(TWO_PI, 2 * Math.PI);
  assert.equal(LN2, Math.LN2);
  assert.equal(LOG2E, Math.LOG2E);
  assert.equal(LOG2_10, 3.321928094887362);
});

test("sin2pi and cos2pi stay within 1e-13 of Math.sin over many cycles", () => {
  let worst = 0;
  for (let i = 0; i <= 200000; i++) {
    const x = -5 + (10 * i) / 200000 + 1e-7 * (i % 7);
    worst = Math.max(worst, Math.abs(sin2pi(x) - Math.sin(2 * Math.PI * x)), Math.abs(cos2pi(x) - Math.cos(2 * Math.PI * x)));
  }
  assert.ok(worst < 1e-13, `worst error ${worst}`);
  assert.equal(sin2pi(0), 0);
  assert.equal(sin2pi(0.5), 0);
  // The degree-17 Taylor polynomial is least accurate at the ends of its range: 4.4e-14 at the peaks.
  assert.ok(Math.abs(sin2pi(0.25) - 1) < 1e-13);
  assert.ok(Math.abs(sin2pi(0.75) + 1) < 1e-13);
});

test("tanPi has relative error below 1e-12 on [0, 0.49]", () => {
  let worst = 0;
  for (let i = 1; i <= 49000; i++) {
    const x = i / 100000;
    worst = Math.max(worst, Math.abs(tanPi(x) / Math.tan(Math.PI * x) - 1));
  }
  assert.ok(worst < 1e-12, `worst relative error ${worst}`);
});

test("exp2 is exact on integers, clamps to [-64, 64] and has relative error below 2e-14", () => {
  for (let n = -64; n <= 64; n++) assert.equal(exp2(n), 2 ** n);
  assert.equal(exp2(1000), 2 ** 64);
  assert.equal(exp2(-1000), 2 ** -64);
  assert.equal(pow2Int(-3), 0.125);
  let worst = 0;
  for (let i = 0; i <= 100000; i++) {
    const x = -60 + (120 * i) / 100000 + 1e-9 * (i % 13);
    worst = Math.max(worst, Math.abs(exp2(x) / 2 ** x - 1));
  }
  assert.ok(worst < 2e-14, `worst relative error ${worst}`);
});

test("log2 is exact on powers of two, refuses non-positive input and has absolute error below 1e-14", () => {
  for (let n = -60; n <= 60; n++) assert.equal(log2(2 ** n), n);
  assert.equal(log2(0), -Infinity);
  assert.equal(log2(-1), -Infinity);
  assert.equal(log2(Number.NaN), -Infinity);
  let worst = 0;
  for (let i = 0; i <= 100000; i++) {
    const x = 10 ** (-12 + (24 * i) / 100000);
    worst = Math.max(worst, Math.abs(log2(x) - Math.log2(x)));
  }
  assert.ok(worst < 1e-14, `worst absolute error ${worst}`);
});

test("decibel conversions round-trip", () => {
  assert.equal(dbToGain(0), 1);
  assert.equal(gainToDb(0), -Infinity);
  for (const d of [-96, -40, -18, -6, -1, 0, 3, 12]) assert.ok(Math.abs(gainToDb(dbToGain(d)) - d) < 1e-12);
  assert.ok(Math.abs(dbToGain(-20) - 0.1) < 1e-15);
});

test("secondsToSamples rounds half up", () => {
  assert.equal(secondsToSamples(0.5, 48000), 24000);
  assert.equal(secondsToSamples(1 / 3, 44100), 14700);
  assert.equal(secondsToSamples(0.0005, 48000), 24);
  assert.equal(secondsToSamples(0, 48000), 0);
});

test("snap rounds to the 1/10000 grid", () => {
  assert.equal(snap(0.33333), 0.3333);
  assert.equal(snap(1.23456), 1.2346);
  assert.equal(snap(2.5), 2.5);
  assert.equal(snap(1e-9), 0);
  assert.equal(snap(-0.25), -0.25);
  assert.equal(snap(19999.99999), 20000);
});

test("smoothstep, curve and softClip have the documented shape", () => {
  assert.equal(smoothstep(0), 0);
  assert.equal(smoothstep(1), 1);
  assert.equal(smoothstep(0.5), 0.5);
  for (const c of [-1, -0.5, 0, 0.5, 1]) {
    const r = curveRatio(c);
    assert.equal(curve(0, r), 0);
    assert.equal(curve(1, r), 1);
    let prev = -1;
    for (let i = 0; i <= 100; i++) {
      const v = curve(i / 100, r);
      assert.ok(v >= prev && Number.isFinite(v));
      prev = v;
    }
  }
  assert.equal(curve(0.5, curveRatio(0)), 0.5);
  assert.ok(curve(0.5, curveRatio(1)) > 0.9);
  assert.ok(curve(0.5, curveRatio(-1)) < 0.1);
  assert.equal(softClip(3), 1);
  assert.equal(softClip(-3), -1);
  assert.equal(softClip(100), 1);
  assert.equal(softClip(0), 0);
  let prev = -2;
  for (let i = -500; i <= 500; i++) {
    const v = softClip(i / 100);
    assert.ok(v >= prev && Math.abs(v) <= 1);
    assert.equal(softClip(-i / 100), -v);
    prev = v;
  }
  assert.ok(Math.abs(softClip(2.9999999) - 1) < 1e-6);
});
