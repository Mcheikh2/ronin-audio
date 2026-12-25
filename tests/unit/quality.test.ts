/**
 * Quality rules checked on every bundled preset at 44.1 and 48 kHz: no clipping, no DC offset, no
 * clicks at the start or end (one-shots), smooth loop seams (loops), and loudness on target unless the
 * peak ceiling stopped it.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { dmath, measure, parsePresetText, render } from "../../src/core/index.ts";
import { presetFiles } from "../helpers.ts";

for (const rate of [44100, 48000]) {
  test(`every preset is clean at ${rate} Hz`, () => {
    let ceilingLimited = 0;
    const started = performance.now();
    let audioSeconds = 0;
    for (const [file, text] of presetFiles()) {
      const r = parsePresetText(text);
      assert.ok(r.ok, file);
      if (!r.ok) continue;
      const p = r.preset;
      const out = render(p, rate);
      const x = out.samples;
      const s = measure(x, rate);
      audioSeconds += s.seconds;
      const ceiling = dmath.dbToGain(p.master.ceiling);
      assert.ok(x.every(Number.isFinite), `${file}: non-finite sample`);
      assert.equal(s.clipped, 0, `${file}: clipped`);
      assert.ok(s.peak <= ceiling * (1 + 1e-12), `${file}: peak ${s.peak} above ceiling ${ceiling}`);
      assert.ok(Math.abs(s.dc) < 0.003, `${file}: DC ${s.dc}`);
      if (p.master.loop) {
        assert.deepEqual(out.loop, { start: 0, end: x.length });
        let maxStep = 0;
        for (let i = 1; i < x.length; i++) maxStep = Math.max(maxStep, Math.abs(x[i]! - x[i - 1]!));
        const seam = Math.abs(x[0]! - x[x.length - 1]!);
        assert.ok(seam <= maxStep, `${file}: loop seam ${seam} > largest step inside ${maxStep}`);
      } else {
        assert.equal(out.loop, null);
        assert.equal(x[0], 0, `${file}: first sample`);
        assert.equal(x[x.length - 1], 0, `${file}: last sample`);
        for (let i = 0; i < 4; i++) {
          assert.ok(Math.abs(x[i]!) < 0.02, `${file}: start click, sample ${i} = ${x[i]}`);
          assert.ok(Math.abs(x[x.length - 1 - i]!) < 0.02, `${file}: end click, sample ${x.length - 1 - i}`);
        }
      }
      if (p.master.normalize === "loudness") {
        const onTarget = Math.abs(s.loudnessLufs - p.master.target) < 0.05;
        const atCeiling = Math.abs(s.peak - ceiling) < 1e-9;
        assert.ok(onTarget || atCeiling, `${file}: ${s.loudnessLufs.toFixed(2)} LUFS, peak ${s.peakDbfs.toFixed(2)} dBFS`);
        if (!onTarget) ceilingLimited++;
      }
    }
    const seconds = (performance.now() - started) / 1000;
    // Generous bound (about 40 times slower than measured on the development machine): catches only
    // accidental slowdowns such as per-sample allocation.
    assert.ok(seconds < 30, `rendering ${audioSeconds.toFixed(1)} s of audio took ${seconds.toFixed(2)} s`);
    assert.ok(ceilingLimited < 20, `${ceilingLimited} presets stopped by the ceiling`);
  });
}
