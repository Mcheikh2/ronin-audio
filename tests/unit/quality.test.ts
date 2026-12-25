/**
 * Quality rules checked on every bundled preset at 44.1 and 48 kHz: no clipping, no DC offset, no
 * clicks at the start or end (one-shots), smooth loop seams and an even level across the crossfade
 * (loops), and loudness on target unless the peak ceiling stopped it.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  dmath,
  generatePreset,
  measure,
  mutatePreset,
  parsePreset,
  parsePresetText,
  PRESET_FORMAT,
  PRESET_VERSION,
  render,
  type Preset,
} from "../../src/core/index.ts";
import { presetFiles, ROOT, seamLevels } from "../helpers.ts";

/** Most the crossfade may sit below the quietest, or above the loudest, 50 ms of the rest of a loop. */
const SEAM_TOLERANCE_DB = 1.5;

function assertEvenSeam(x: Float64Array, rate: number, crossfade: number, what: string): void {
  const s = seamLevels(x, rate, crossfade);
  const detail = `crossfade ${s.fadeMin.toFixed(1)} to ${s.fadeMax.toFixed(1)} dB, rest ${s.restMin.toFixed(1)} to ${s.restMax.toFixed(1)} dB`;
  assert.ok(s.fadeMin >= s.restMin - SEAM_TOLERANCE_DB, `${what}: level dips at the loop seam (${detail})`);
  assert.ok(s.fadeMax <= s.restMax + SEAM_TOLERANCE_DB, `${what}: level swells at the loop seam (${detail})`);
}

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
        assertEvenSeam(x, rate, p.master.crossfade, file);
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

test("generated ambience loops keep an even level across the seam", () => {
  for (let seed = 1; seed <= 12; seed++) {
    const p = generatePreset("ambience", seed);
    assert.ok(p.master.loop);
    assertEvenSeam(render(p, 44100).samples, 44100, p.master.crossfade, `ambience seed ${seed}`);
  }
});

/** A sine whose voice and master gains are both `db`: quiet enough at -30 dB to meet the absolute gate. */
function quietSine(db: number): Preset {
  const r = parsePreset({
    format: PRESET_FORMAT,
    version: PRESET_VERSION,
    voices: [{ wave: "sine", freq: 440, gain: db, env: { attack: 0.01, decay: 0.1, sustain: 0.5, sustainTime: 0.3, release: 0.2 } }],
    master: { gain: db },
  });
  if (!r.ok) throw new Error(r.errors.join("; "));
  return r.preset;
}

test("loudness normalisation lands on the target when the gain moves quiet blocks across the absolute gate", () => {
  // 0.1.0 applied one gain computed at the sound's own level. The absolute gate (-70 LUFS) does not move
  // with the gain, so the quiet blocks of a tail joined the measure once the gain was applied: the -30 dB
  // sine landed at -19.31 LUFS, and the mutated ambience, with one long quiet voice, at -15.61 LUFS. The
  // -48 dB sine was entirely below the gate, so it was not normalised at all (-96 dBFS peak). Found by the
  // independent review.
  const field = parsePresetText(readFileSync(join(ROOT, "presets/ambience/electric-field.json"), "utf8"));
  assert.ok(field.ok);
  if (!field.ok) return;
  const cases: [string, Preset, number][] = [
    ["sine at -30 dB", quietSine(-30), 44100],
    ["sine at -30 dB", quietSine(-30), 48000],
    ["sine at -48 dB", quietSine(-48), 48000],
    ["electric field mutated (seed 7, amount 1)", mutatePreset(field.preset, 7, 1), 44100],
  ];
  for (const [what, p, rate] of cases) {
    const s = measure(render(p, rate).samples, rate);
    assert.ok(s.peak < dmath.dbToGain(p.master.ceiling), `${what} at ${rate} Hz: stopped by the ceiling`);
    assert.ok(Math.abs(s.loudnessLufs - p.master.target) < 0.01, `${what} at ${rate} Hz: ${s.loudnessLufs.toFixed(3)} LUFS`);
  }
});
