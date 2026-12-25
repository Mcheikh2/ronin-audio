/**
 * Seeded variations in code: five generated laser presets, then three mutations of the first one.
 * The same seeds always give the same presets, so the printed hashes never change.
 *
 *   node examples/variations.ts
 */
import { createHash } from "node:crypto";
import { canonicalJson, generatePreset, mutatePreset, render, measure, type Preset } from "../src/core/index.ts";

function describe(label: string, preset: Preset): void {
  const { samples, sampleRate } = render(preset, 48000);
  const stats = measure(samples, sampleRate);
  const hash = createHash("sha256").update(canonicalJson(preset)).digest("hex").slice(0, 12);
  console.log(`${label.padEnd(14)} ${preset.name.padEnd(18)} ${stats.seconds.toFixed(3)} s  ${stats.loudnessLufs.toFixed(1)} LUFS  sha256:${hash}`);
}

const first = generatePreset("laser", 1);
for (let seed = 1; seed <= 5; seed++) describe(`laser seed ${seed}`, generatePreset("laser", seed));
for (let seed = 1; seed <= 3; seed++) describe(`mutation ${seed}`, mutatePreset(first, seed, 0.2));
