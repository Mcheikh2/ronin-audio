/**
 * Ronin Audio core: deterministic procedural sound effects.
 *
 *   import { parsePresetText, render, encodeWav } from "ronin-audio";
 *   const parsed = parsePresetText(json);
 *   if (parsed.ok) {
 *     const { samples, sampleRate, loop } = render(parsed.preset, 48000);
 *     const wav = encodeWav(samples, sampleRate, { loop });
 *   }
 *
 * No DOM and no Node APIs are used here, so the same module runs in browsers, workers and Node.
 */
export * from "./schema.ts";
export * from "./preset.ts";
export { render, renderLength, checkSampleRate, CONTROL_BLOCK, MIN_SAMPLE_RATE, MAX_SAMPLE_RATE, type RenderResult } from "./render.ts";
export { loudness, kWeighting, LUFS_OFFSET, type Biquad } from "./loudness.ts";
export { encodeWav, decodeWav, int16Samples, toInt16, WavError, MAX_WAV_BYTES, type DecodedWav, type EncodeOptions } from "./wav.ts";
export { measure, waveformColumns, spectrum, spectrogram, fft, type SoundStats, type Spectrogram } from "./analysis.ts";
export { generatePreset, mutatePreset, GENERATOR_CATEGORIES } from "./generate.ts";
export { Rng, hash32 } from "./prng.ts";
export { slug } from "./names.ts";
export * as dmath from "./dmath.ts";

export const VERSION = "0.3.0";
