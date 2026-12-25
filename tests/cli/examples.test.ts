/**
 * The examples in examples/ run and do what their comments say.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { int16Samples, measure, parsePresetText, render, toInt16 } from "../../src/core/index.ts";
import { ROOT, scratchDir } from "../helpers.ts";

const { dir, cleanup } = scratchDir("examples");
after(cleanup);

const node = (...args: string[]) => spawnSync(process.execPath, args, { cwd: ROOT, encoding: "utf8" });

test("examples/render-wav.ts writes the WAV that the library renders", () => {
  const out = join(dir, "coil-snap.wav");
  const run = node("examples/render-wav.ts", "presets/laser/coil-snap.json", out, "44100");
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /^Coil Snap: 0\.261 s at 44100 Hz, -18\.0 LUFS, peak /);
  const parsed = parsePresetText(readFileSync(join(ROOT, "presets/laser/coil-snap.json"), "utf8"));
  assert.ok(parsed.ok);
  const expected = render(parsed.preset, 44100).samples;
  const ints = int16Samples(readFileSync(out));
  assert.equal(ints.length, expected.length);
  for (let i = 0; i < ints.length; i++) assert.equal(ints[i], toInt16(expected[i]!), `sample ${i}`);
});

test("examples/render-wav.ts refuses an invalid preset with the validator's message", () => {
  const run = node("examples/render-wav.ts", "package.json", join(dir, "x.wav"));
  assert.equal(run.status, 1);
  assert.match(run.stderr, /format: missing/);
});

test("examples/variations.ts prints the same eight seeded presets every run", () => {
  const first = node("examples/variations.ts");
  const second = node("examples/variations.ts");
  assert.equal(first.status, 0, first.stderr);
  const lines = first.stdout.trim().split("\n");
  assert.equal(lines.length, 8);
  assert.match(lines[0]!, /^laser seed 1 +Laser 1 /);
  assert.equal(first.stdout, second.stdout);
  assert.equal(new Set(lines.map((l) => l.slice(-19))).size, 8, "eight different preset hashes");
});

test("the example presets are valid and clean: no clipping, no DC, silent ends, level on target", () => {
  const folder = join(ROOT, "examples", "presets");
  const files = readdirSync(folder).filter((f) => f.endsWith(".json"));
  assert.ok(files.length >= 2);
  for (const file of files) {
    const parsed = parsePresetText(readFileSync(join(folder, file), "utf8"));
    assert.ok(parsed.ok, `${file}: ${parsed.ok ? "" : parsed.errors.join("; ")}`);
    for (const rate of [44100, 48000]) {
      const { samples } = render(parsed.preset, rate);
      const stats = measure(samples, rate);
      assert.equal(stats.clipped, 0, file);
      assert.ok(Math.abs(stats.dc) < 0.003, `${file}: DC ${stats.dc}`);
      assert.equal(stats.first, 0, file);
      assert.equal(stats.last, 0, file);
      assert.ok(Math.abs(stats.loudnessLufs - parsed.preset.master.target) <= 0.05 || Math.abs(stats.peakDbfs - parsed.preset.master.ceiling) <= 0.05, `${file}: ${stats.loudnessLufs} LUFS`);
    }
  }
});
