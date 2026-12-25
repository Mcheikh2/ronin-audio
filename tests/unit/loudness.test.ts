import assert from "node:assert/strict";
import { test } from "node:test";
import { kWeighting, loudness } from "../../src/core/index.ts";

const sine = (freq: number, amp: number, seconds: number, fs: number): Float64Array => {
  const x = new Float64Array(Math.round(seconds * fs));
  for (let i = 0; i < x.length; i++) x[i] = amp * Math.sin((2 * Math.PI * freq * i) / fs);
  return x;
};

test("K-weighting at 48 kHz matches the coefficient table of ITU-R BS.1770-4", () => {
  const [shelf, hp] = kWeighting(48000);
  const table = {
    shelf: { b0: 1.53512485958697, b1: -2.69169618940638, b2: 1.19839281085285, a1: -1.69065929318241, a2: 0.73248077421585 },
    hp: { b0: 1, b1: -2, b2: 1, a1: -1.99004745483398, a2: 0.99007225036621 },
  };
  for (const key of ["b0", "b1", "b2", "a1", "a2"] as const) {
    assert.ok(Math.abs(shelf[key] - table.shelf[key]) < 1e-12, `shelf ${key}: ${shelf[key]}`);
    assert.ok(Math.abs(hp[key] - table.hp[key]) < 1e-12, `high pass ${key}: ${hp[key]}`);
  }
});

test("a full-scale 997 Hz sine reads -3.01 LUFS; -20 dB reads -23.01", () => {
  for (const fs of [44100, 48000]) {
    assert.ok(Math.abs(loudness(sine(997, 1, 5, fs), fs) + 3.01) < 0.02, `${fs}: ${loudness(sine(997, 1, 5, fs), fs)}`);
    assert.ok(Math.abs(loudness(sine(997, 0.1, 5, fs), fs) + 23.01) < 0.02);
  }
});

// Expected values follow the block arithmetic of BS.1770: 400 ms blocks every 100 ms. Blocks that
// straddle a change hold a share of each part; they pass a gate when their mean square does.
const TONE = loudness(sine(997, 1, 5, 48000), 48000);

test("silence is -Infinity; the absolute gate drops silent blocks", () => {
  assert.equal(loudness(new Float64Array(0), 48000), -Infinity);
  assert.equal(loudness(new Float64Array(48000), 48000), -Infinity);
  // 1 s of tone, then 9 s of silence: 7 full blocks, 3 partial ones (3/4, 1/2, 1/4), the rest silent.
  const x = new Float64Array(48000 * 10);
  x.set(sine(997, 1, 1, 48000));
  const expected = TONE + 10 * Math.log10((7 + 0.75 + 0.5 + 0.25) / 10);
  assert.ok(Math.abs(loudness(x, 48000) - expected) < 0.02, `${loudness(x, 48000)} vs ${expected}`);
});

test("the relative gate drops passages more than 10 LU below the rest", () => {
  const fs = 48000;
  const quiet = 10 ** (-30 / 10); // mean square of the -30 dB part, relative to the tone
  const x = new Float64Array(fs * 4);
  x.set(sine(997, 1, 2, fs));
  x.set(sine(997, 10 ** (-30 / 20), 2, fs), fs * 2);
  // 17 loud blocks and 3 mixed ones pass; the 17 quiet blocks fall under the relative gate.
  const mixed = 0.75 + 0.25 * quiet + (0.5 + 0.5 * quiet) + (0.25 + 0.75 * quiet);
  const expected = TONE + 10 * Math.log10((17 + mixed) / 20);
  assert.ok(Math.abs(loudness(x, fs) - expected) < 0.02, `${loudness(x, fs)} vs ${expected}`);
  // Without the quiet part's exclusion the reading would be about 3 LU lower.
  assert.ok(loudness(x, fs) > TONE - 0.5);
});

test("a sound shorter than one 400 ms block is measured over its whole length", () => {
  const fs = 48000;
  const short = loudness(sine(997, 1, 0.1, fs), fs);
  assert.ok(Number.isFinite(short) && Math.abs(short + 3.01) < 0.5, String(short));
});
