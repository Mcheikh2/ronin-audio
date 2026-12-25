/**
 * Renders presets off the main thread with the same deterministic core as the CLI and Godot, then
 * measures the result. Samples are transferred back without copying.
 */
import { measure, render, spectrogram, spectrum, type Preset, type SoundStats, type Spectrogram } from "../../src/core/index.ts";

export interface RenderRequest {
  id: number;
  preset: Preset;
  sampleRate: number;
}

export type RenderReply =
  | {
      id: number;
      ok: true;
      samples: Float64Array;
      loop: { start: number; end: number } | null;
      normGain: number;
      stats: SoundStats;
      spectrum: Float64Array;
      spectrogram: Spectrogram;
      renderMs: number;
    }
  | { id: number; ok: false; error: string };

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<RenderRequest>) => void) | null;
  postMessage(message: RenderReply, transfer: Transferable[]): void;
};

scope.onmessage = (e) => {
  const { id, preset, sampleRate } = e.data;
  try {
    const t0 = performance.now();
    const result = render(preset, sampleRate);
    const renderMs = performance.now() - t0;
    const stats = measure(result.samples, sampleRate);
    const spec = spectrum(result.samples, 4096);
    const gram = spectrogram(result.samples, 1024, 360);
    scope.postMessage(
      { id, ok: true, samples: result.samples, loop: result.loop, normGain: result.normGain, stats, spectrum: spec, spectrogram: gram, renderMs },
      [result.samples.buffer, spec.buffer, gram.data.buffer],
    );
  } catch (err) {
    scope.postMessage({ id, ok: false, error: err instanceof Error ? err.message : String(err) }, []);
  }
};
