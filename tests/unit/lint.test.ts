/**
 * Source rules that keep the renderer deterministic, and generated files in sync.
 * The render path may use only IEEE-exact operations and the polynomial math of dmath.ts.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { ROOT } from "../helpers.ts";
import { generate as generateSchema, SCHEMA_GD_PATH } from "../../scripts/gen-godot-schema.ts";
import { differences } from "../../scripts/sync-godot-presets.ts";
import { FIXTURE_PATH, generate as generateFixtures } from "../../scripts/gen-godot-fixtures.ts";
import { DOC_PATH, generate as generatePresetDoc } from "../../scripts/gen-preset-doc.ts";

const RENDER_PATH = ["dmath.ts", "prng.ts", "render.ts", "loudness.ts", "preset.ts", "schema.ts", "generate.ts"];

/** Source without comments, so rules are not tripped by prose. */
function code(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

test("the render path uses no platform math, no Math.random and no exponent operator", () => {
  const forbidden = /Math\.(sin|cos|tan|asin|acos|atan|atan2|exp|expm1|pow|log|log2|log10|log1p|sinh|cosh|tanh|cbrt|hypot|random|fround)\b|\*\*/;
  for (const file of RENDER_PATH) {
    const lines = code(readFileSync(join(ROOT, "src/core", file), "utf8")).split("\n");
    lines.forEach((line, i) => assert.ok(!forbidden.test(line), `src/core/${file}:${i + 1}: ${line.trim()}`));
  }
});

test("the core imports neither Node nor DOM APIs", () => {
  for (const file of readdirSync(join(ROOT, "src/core"))) {
    const text = code(readFileSync(join(ROOT, "src/core", file), "utf8"));
    assert.ok(!/from\s+["']node:/.test(text), `src/core/${file} imports a Node module`);
    assert.ok(!/\b(document|window|navigator|localStorage|AudioContext)\b/.test(text), `src/core/${file} uses a DOM API`);
    const imports = [...text.matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]!);
    for (const spec of imports) assert.ok(spec.startsWith("./"), `src/core/${file} imports ${spec}`);
  }
});

test("the GDScript runtime uses no engine math or engine random numbers in the render path", () => {
  const dir = join(ROOT, "godot/addons/ronin_audio");
  // Engine globals only: a call not preceded by "." (RMath.smoothstep is ours) and not a definition.
  const forbidden = /(?<![.\w])(sin|cos|tan|exp|pow|log|sqrt|lerp|randf|randi|randf_range|randi_range|snappedf|snapped|db_to_linear|linear_to_db|ease|smoothstep)\s*\(/;
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".gd"))) {
    const lines = readFileSync(join(dir, file), "utf8").replace(/#.*$/gm, "").split("\n");
    lines.forEach((line, i) => {
      // A function's own name is not a call; sqrt(2.0) is exact (IEEE square root is correctly rounded).
      const body = line.replace(/^\s*(static\s+)?func\s+\w+/, "").replace(/sqrt\(2\.0\)/g, "");
      if (forbidden.test(body)) assert.fail(`godot/addons/ronin_audio/${file}:${i + 1}: ${line.trim()}`);
    });
  }
});

test("generated GDScript schema, Godot test fixtures, the demo's preset copy and the format reference are up to date", () => {
  assert.equal(readFileSync(SCHEMA_GD_PATH, "utf8"), generateSchema(), "run: node scripts/gen-godot-schema.ts");
  assert.equal(readFileSync(FIXTURE_PATH, "utf8"), generateFixtures(), "run: node scripts/gen-godot-fixtures.ts");
  assert.deepEqual(differences(), [], "run: node scripts/sync-godot-presets.ts");
  assert.equal(readFileSync(DOC_PATH, "utf8"), generatePresetDoc(), "run: node scripts/gen-preset-doc.ts");
});
