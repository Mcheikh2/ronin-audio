/**
 * Render one preset to a WAV file with the library API.
 *
 *   node examples/render-wav.ts presets/laser/coil-snap.json coil-snap.wav [48000]
 *
 * Inside this repository the import below points at the source. In your own project, after
 * installing the package, import the same names from "ronin-audio".
 */
import { readFileSync, writeFileSync } from "node:fs";
import { encodeWav, measure, parsePresetText, render } from "../src/core/index.ts";

const [input, output, rateText = "48000"] = process.argv.slice(2);
if (!input || !output) {
  console.error("usage: node examples/render-wav.ts <preset.json> <out.wav> [sample rate]");
  process.exit(2);
}

const parsed = parsePresetText(readFileSync(input, "utf8"));
if (!parsed.ok) {
  for (const message of parsed.errors) console.error(message);
  process.exit(1);
}

const result = render(parsed.preset, Number(rateText));
writeFileSync(output, encodeWav(result.samples, result.sampleRate, { loop: result.loop }));

const stats = measure(result.samples, result.sampleRate);
console.log(
  `${parsed.preset.name}: ${stats.seconds.toFixed(3)} s at ${result.sampleRate} Hz, ` +
    `${stats.loudnessLufs.toFixed(1)} LUFS, peak ${stats.peakDbfs.toFixed(1)} dBFS -> ${output}`,
);
