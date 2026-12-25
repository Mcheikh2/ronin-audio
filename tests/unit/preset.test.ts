import assert from "node:assert/strict";
import { test } from "node:test";
import {
  canonicalJson,
  clonePreset,
  defaultPreset,
  MAX_PRESET_BYTES,
  parsePreset,
  parsePresetText,
  presetToJson,
  safeText,
} from "../../src/core/index.ts";
import { presetFiles } from "../helpers.ts";

const base = { format: "ronin-audio-preset", version: 1 };
const errorsOf = (value: unknown): string[] => {
  const r = parsePreset(value);
  return r.ok ? [] : r.errors;
};

test("the bundled presets are valid, uniquely named and evenly spread over the categories", () => {
  const files = presetFiles();
  assert.ok(files.length >= 50, `${files.length} presets`);
  const perCategory = new Map<string, number>();
  const names = new Set<string>();
  for (const [file, text] of files) {
    const r = parsePresetText(text);
    assert.ok(r.ok, `${file}: ${r.ok ? "" : r.errors.join("; ")}`);
    if (!r.ok) continue;
    assert.equal(file.split("/")[0], r.preset.category, `${file} sits in the wrong folder`);
    perCategory.set(r.preset.category, (perCategory.get(r.preset.category) ?? 0) + 1);
    assert.ok(!names.has(r.preset.name), `duplicate name ${r.preset.name}`);
    names.add(r.preset.name);
  }
  for (const c of ["hit", "jump", "pickup", "laser", "explosion", "ui", "footstep", "ambience"]) {
    assert.ok((perCategory.get(c) ?? 0) >= 5, `${c}: ${perCategory.get(c) ?? 0} presets`);
  }
});

test("missing fields take their defaults", () => {
  const p = defaultPreset();
  assert.equal(p.name, "Untitled");
  assert.equal(p.voices.length, 1);
  assert.equal(p.voices[0]!.wave, "square");
  assert.equal(p.voices[0]!.freq, 440);
  assert.equal(p.master.normalize, "loudness");
  assert.equal(p.master.target, -18);
  assert.equal(p.master.ceiling, -1);
  assert.deepEqual(p.voices[0]!.arp.steps, []);
});

test("numbers are snapped to the 1/10000 grid on load", () => {
  const r = parsePreset({ ...base, voices: [{ freq: 440.123456, duty: 0.33333333 }] });
  assert.ok(r.ok);
  if (r.ok) {
    assert.equal(r.preset.voices[0]!.freq, 440.1235);
    assert.equal(r.preset.voices[0]!.duty, 0.3333);
  }
});

test("invalid presets are refused with a message naming the field", () => {
  const cases: [unknown, RegExp][] = [
    [null, /expected an object/],
    [[], /expected an object/],
    ["text", /expected an object/],
    [{}, /format: missing/],
    [{ format: "ronin-audio-preset" }, /version: missing/],
    [{ ...base, format: "sfxr" }, /format/],
    [{ ...base, version: 2 }, /newer than this renderer supports/],
    [{ ...base, version: 0 }, /version/],
    [{ ...base, evil: 1 }, /evil: unknown key/],
    [{ ...base, voices: [] }, /voices/],
    [{ ...base, voices: [{}, {}, {}, {}] }, /voices/],
    [{ ...base, voices: [{ freq: 5 }] }, /voices\[0\]\.freq/],
    [{ ...base, voices: [{ freq: "440" }] }, /voices\[0\]\.freq: expected a number/],
    [{ ...base, voices: [{ freq: Number.NaN }] }, /voices\[0\]\.freq/],
    [{ ...base, voices: [{ wave: "organ" }] }, /voices\[0\]\.wave/],
    [{ ...base, voices: [{ arp: { steps: new Array(17).fill(0) } }] }, /voices\[0\]\.arp\.steps/],
    [{ ...base, voices: [{ arp: { steps: [49] } }] }, /voices\[0\]\.arp\.steps\[0\]/],
    [{ ...base, seed: -1 }, /seed/],
    [{ ...base, seed: 2 ** 32 }, /seed/],
    [{ ...base, seed: 1.5 }, /seed/],
    [{ ...base, master: { loop: "yes" } }, /master\.loop/],
    [{ ...base, fx: { crush: { bits: 1 } } }, /fx\.crush\.bits/],
    [{ ...base, name: 42 }, /name/],
    [{ ...base, name: "x".repeat(65) }, /name/],
    [{ ...base, name: "bell\u0007" }, /name/],
    [{ ...base, name: "safe\u202eexe.wav" }, /name/],
    [{ ...base, voices: [{ env: { sustainTime: 30 }, start: 5 }] }, /the limit is 30 s/],
  ];
  for (const [value, pattern] of cases) {
    const errors = errorsOf(value);
    assert.ok(errors.length > 0, `accepted: ${JSON.stringify(value)?.slice(0, 80)}`);
    assert.ok(errors.some((e) => pattern.test(e)), `${JSON.stringify(value)?.slice(0, 80)} -> ${errors.join("; ")}`);
  }
});

test("all errors are reported at once", () => {
  const errors = errorsOf({ ...base, name: 1, seed: "x", voices: [{ freq: -1, wave: 2 }] });
  assert.ok(errors.length >= 4, errors.join("; "));
});

test("a name of 64 code points is fine even with characters outside the BMP", () => {
  assert.deepEqual(errorsOf({ ...base, name: "\u{1F50A}".repeat(64) }), []);
  assert.ok(errorsOf({ ...base, name: "\u{1F50A}".repeat(65) }).length > 0);
});

test("__proto__ and constructor keys are refused and never touch Object.prototype", () => {
  const text = `{"format":"ronin-audio-preset","version":1,"__proto__":{"polluted":true},"voices":[{"constructor":{"prototype":{"polluted":true}}}]}`;
  const r = parsePresetText(text);
  assert.equal(r.ok, false);
  if (!r.ok) {
    assert.ok(r.errors.some((e) => e.includes("__proto__")), r.errors.join("; "));
    assert.ok(r.errors.some((e) => e.includes("constructor")), r.errors.join("; "));
  }
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
});

test("text input: size limit, bad JSON and Infinity", () => {
  const big = parsePresetText(" ".repeat(MAX_PRESET_BYTES + 1));
  assert.equal(big.ok, false);
  const bad = parsePresetText("{nope");
  assert.ok(!bad.ok && /not valid JSON/.test(bad.errors[0]!));
  const inf = parsePresetText(`{"format":"ronin-audio-preset","version":1,"voices":[{"freq":1e999}]}`);
  assert.ok(!inf.ok && /expected a number/.test(inf.errors.join(";")));
});

test("a byte order mark at the start of the text is ignored, as in the GDScript runtime", () => {
  const text = JSON.stringify(base);
  const r = parsePresetText("\ufeff" + text);
  assert.ok(r.ok, r.ok ? "" : r.errors.join("; "));
  assert.equal(parsePresetText(text.slice(0, 1) + "\ufeff" + text.slice(1)).ok, false, "only at the start");
});

test("a lone UTF-16 surrogate in text is refused, as Godot's JSON parser does; a pair is fine", () => {
  assert.match(errorsOf({ ...base, name: "a\ud800b" }).join(), /name: contains a lone UTF-16 surrogate/);
  assert.match(errorsOf({ ...base, name: "end\udc00" }).join(), /lone UTF-16 surrogate/);
  assert.deepEqual(errorsOf({ ...base, name: "ray \ud83d\udd2b" }), []);
  assert.equal(parsePresetText('{"format": "ronin-audio-preset", "version": 1, "name": "x\\ud800"}').ok, false);
});

test("safeText escapes control and bidi characters", () => {
  assert.equal(safeText("a\u001b[31mred"), "a\\u001b[31mred");
  assert.equal(safeText("x\u202ey"), "x\\u202ey");
  assert.equal(safeText("abcdef", 3), "abc...");
});

test("safeText shortens by characters, as the Godot runtime does, never splitting a surrogate pair", () => {
  // An unknown key of 30 emoji and a letter is 31 characters (61 UTF-16 units): within the 40 kept.
  const key = "\u{1F600}".repeat(30) + "x";
  assert.equal(safeText(key, 40), key);
  assert.deepEqual(errorsOf({ ...base, [key]: 1 }), [`${key}: unknown key`]);
  const long = "\u{1F600}".repeat(41);
  assert.equal(safeText(long, 40), "\u{1F600}".repeat(40) + "...");
});

test("canonical JSON is stable and saving round-trips", () => {
  for (const [, text] of presetFiles()) {
    const r = parsePresetText(text);
    assert.ok(r.ok);
    if (!r.ok) continue;
    const again = parsePresetText(presetToJson(r.preset));
    assert.ok(again.ok);
    if (!again.ok) continue;
    assert.equal(canonicalJson(again.preset), canonicalJson(r.preset));
    assert.deepEqual(clonePreset(r.preset), r.preset);
  }
  const a = parsePreset({ ...base, name: "A", seed: 3 });
  const b = parsePreset({ seed: 3, name: "A", version: 1, format: "ronin-audio-preset" });
  assert.ok(a.ok && b.ok);
  if (a.ok && b.ok) assert.equal(canonicalJson(a.preset), canonicalJson(b.preset));
});
