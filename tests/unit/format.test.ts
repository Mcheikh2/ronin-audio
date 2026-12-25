/** Readout and preset-list formatting of the web tool (app/src/format.ts). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fixed, lengthParts } from "../../app/src/format.ts";
import { parsePresetText, render, renderLength } from "../../src/core/index.ts";
import { presetFiles } from "../helpers.ts";

test("a readout that rounds to zero shows no minus sign", () => {
  assert.equal(fixed(-0.0001, 2), "0.00");
  assert.equal(fixed(-0.004, 2), "0.00");
  assert.equal(fixed(-0, 1), "0.0");
  assert.equal(fixed(-0.04, 1), "0.0");
  assert.equal(fixed(-0.006, 2), "-0.01");
  assert.equal(fixed(-3.4, 1), "-3.4");
  assert.equal(fixed(0.0001, 2), "0.00");
  assert.equal(fixed(12.345, 0), "12");
});

test("lengths: whole milliseconds under a second, else seconds", () => {
  assert.deepEqual(lengthParts(0.181), ["181", "ms"]);
  assert.deepEqual(lengthParts(0.9996), ["1000", "ms"]);
  assert.deepEqual(lengthParts(1.25), ["1.250", "s"]);
  assert.deepEqual(lengthParts(1.25, 1), ["1.3", "s"]);
});

test("the preset list shows the length the Length readout shows after the render, for every bundled one-shot", () => {
  let oneShots = 0;
  const oldDiffers = { 44100: 0, 48000: 0 };
  for (const [file, text] of presetFiles()) {
    const r = parsePresetText(text);
    assert.ok(r.ok, file);
    if (!r.ok || r.preset.master.loop) continue;
    oneShots++;
    // The list of 0.2.0 showed the nominal length, the sum of the envelope times without the renderer's
    // minimum envelope times or the delay echoes.
    let nominal = 0;
    for (const v of r.preset.voices) nominal = Math.max(nominal, v.start + v.env.attack + v.env.decay + v.env.sustainTime + v.env.release);
    const oldLabel = nominal < 1 ? `${Math.round(nominal * 1000)} ms` : `${nominal.toFixed(1)} s`;
    for (const rate of [44100, 48000] as const) {
      const rendered = render(r.preset, rate);
      const readout = lengthParts(rendered.samples.length / rate);
      if (oldLabel !== lengthParts(rendered.samples.length / rate, 1).join(" ")) oldDiffers[rate]++;
      const listed = lengthParts(renderLength(r.preset, rate) / rate);
      // The list uses one decimal for seconds; the readout three. Under a second both show whole ms.
      if (readout[1] === "ms") assert.deepEqual(listed, readout, `${file} at ${rate} Hz`);
      else assert.equal(lengthParts(renderLength(r.preset, rate) / rate, 1)[0], Number(readout[0]).toFixed(1), `${file} at ${rate} Hz`);
    }
  }
  assert.ok(oneShots >= 40, `${oneShots} one-shot presets`);
  console.log(`one-shot presets: ${oneShots}; the 0.2.0 list label differed from the readout for ${oldDiffers[44100]} at 44.1 kHz and ${oldDiffers[48000]} at 48 kHz`);
});
