/**
 * Determinism: the same preset gives the same float64 samples every time, and the bundled presets
 * render to pinned SHA-256 digests (the GDScript runtime reproduces the same bits: npm run parity).
 * A change to any digest means the sound changed: update the digests only on purpose.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import {
  canonicalJson,
  generatePreset,
  GENERATOR_CATEGORIES,
  mutatePreset,
  parsePreset,
  parsePresetText,
  render,
} from "../../src/core/index.ts";
import { presetFiles } from "../helpers.ts";

const digest = (x: Float64Array): string =>
  createHash("sha256").update(new Uint8Array(x.buffer, x.byteOffset, x.byteLength)).digest("hex");

const GOLDEN: Record<number, { all: string; one: Record<string, string> }> = {
  44100: {
    all: "5c22a6b063b401443b376fd1495c9733fb1e9e4758611b1b7a4863a8c2558173",
    one: {
      "ambience/rain-on-glass.json": "e8a49c185e283c90cdd30a5b2ba7180a273f0392518013f074cfed383dbf296d",
      "explosion/barrel-burst.json": "19803bb0044e84735ff326ce4703e104787b5409a7cc28c915662b57aa5bf65e",
      "laser/coil-snap.json": "088dd30d7c95355a813dfbafc26783107c26973b06a2952cf0e70d09236cdd25",
      "ui/tick.json": "19e9e6e7172691b357347b41a2d9d327467c96453964f732a7e1ffb6f89d698d",
    },
  },
  48000: {
    all: "8993e0b815f75a6c0de05ec9b117669be063f1975646e334e7244ba3ffb673b1",
    one: {
      "ambience/rain-on-glass.json": "5067ed4abc3f5a91105cc743febb1f491bf7df7932620e3bee85ed4e3c80f4a2",
      "explosion/barrel-burst.json": "1c97a87c9cbb723369d837c2b6d7adbcb2814209eeedccc4b7fbaa3f55a5940f",
      "laser/coil-snap.json": "8132db8bde16b0a831c529c68da48ba4ed6ac4fdb0040a34c489c9fe7a7e7dd4",
      "ui/tick.json": "687919f50a6b10cebc05765bf7d051109afac9280e06299e075a439e014cd3a2",
    },
  },
};

test("rendering twice gives identical samples", () => {
  for (const [file, text] of presetFiles().slice(0, 12)) {
    const r = parsePresetText(text);
    assert.ok(r.ok);
    if (!r.ok) continue;
    assert.equal(digest(render(r.preset, 48000).samples), digest(render(r.preset, 48000).samples), file);
  }
});

test("bundled presets render to the pinned digests at 44.1 and 48 kHz", () => {
  for (const rate of [44100, 48000]) {
    const all = createHash("sha256");
    for (const [file, text] of presetFiles()) {
      const r = parsePresetText(text);
      assert.ok(r.ok, file);
      if (!r.ok) continue;
      const x = render(r.preset, rate).samples;
      all.update(new Uint8Array(x.buffer, x.byteOffset, x.byteLength));
      const expected = GOLDEN[rate]!.one[file];
      if (expected) assert.equal(digest(x), expected, `${file} at ${rate} Hz`);
    }
    assert.equal(all.digest("hex"), GOLDEN[rate]!.all, `all presets at ${rate} Hz`);
  }
});

test("generators: same seed, same preset; every result is valid and renders cleanly", () => {
  for (const category of GENERATOR_CATEGORIES) {
    for (let seed = 0; seed < 120; seed++) {
      const a = generatePreset(category, seed);
      assert.equal(canonicalJson(a), canonicalJson(generatePreset(category, seed)));
      assert.equal(a.category, category);
      assert.equal(a.seed, seed);
      const again = parsePreset(JSON.parse(JSON.stringify(a)));
      assert.ok(again.ok, `${category} ${seed}: ${again.ok ? "" : again.errors.join("; ")}`);
      if (seed % 20 === 0) {
        const x = render(a, 44100).samples;
        assert.ok(x.length > 0 && x.length <= 31 * 44100);
        assert.ok(x.every((v) => Number.isFinite(v) && Math.abs(v) < 1), `${category} ${seed}`);
      }
    }
    assert.notEqual(canonicalJson(generatePreset(category, 1)), canonicalJson(generatePreset(category, 2)));
  }
  for (const seed of [4294967295, 2147483648]) assert.ok(parsePreset(JSON.parse(JSON.stringify(generatePreset("laser", seed)))).ok);
});

test("mutations: same seed, same result; always valid; they change the preset", () => {
  let changed = 0;
  let total = 0;
  for (const [file, text] of presetFiles()) {
    const r = parsePresetText(text);
    assert.ok(r.ok);
    if (!r.ok) continue;
    for (let seed = 1; seed <= 6; seed++) {
      const m = mutatePreset(r.preset, seed);
      assert.equal(canonicalJson(m), canonicalJson(mutatePreset(r.preset, seed)));
      const again = parsePreset(JSON.parse(JSON.stringify(m)));
      assert.ok(again.ok, `${file} mutation ${seed}: ${again.ok ? "" : again.errors.join("; ")}`);
      total++;
      if (canonicalJson(m) !== canonicalJson(r.preset)) changed++;
    }
    // The original is never modified.
    assert.equal(canonicalJson(r.preset), canonicalJson((parsePresetText(text) as { ok: true; preset: typeof r.preset }).preset));
  }
  assert.equal(changed, total);
});
