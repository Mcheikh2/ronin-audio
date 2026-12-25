/**
 * Copies presets/ into godot/demo/presets/ (the Godot demo can only read files inside its project).
 *
 *   node scripts/sync-godot-presets.ts           copy, removing stale files
 *   node scripts/sync-godot-presets.ts --check   exit 1 if the copy differs from presets/
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const source = join(root, "presets");
const target = join(root, "godot", "demo", "presets");

/** Every .json file under base, as forward-slash paths relative to base, sorted. */
function walk(base: string, dir = base): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(base, p));
    else if (name.endsWith(".json")) out.push(relative(base, p).replace(/\\/g, "/"));
  }
  return out;
}

export function differences(): string[] {
  const have = new Set(walk(target));
  const diffs: string[] = [];
  for (const f of walk(source)) {
    if (!have.has(f)) diffs.push(`missing ${f}`);
    else if (readFileSync(join(source, f), "utf8") !== readFileSync(join(target, f), "utf8")) diffs.push(`changed ${f}`);
    have.delete(f);
  }
  for (const f of have) diffs.push(`extra ${f}`);
  return diffs;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  if (process.argv.includes("--check")) {
    const diffs = differences();
    if (diffs.length > 0) {
      console.error("godot/demo/presets differs from presets/: " + diffs.join(", ") + "\nrun node scripts/sync-godot-presets.ts");
      process.exit(1);
    }
    console.log("godot/demo/presets matches presets/");
  } else {
    rmSync(target, { recursive: true, force: true });
    const files = walk(source);
    for (const f of files) {
      mkdirSync(dirname(join(target, f)), { recursive: true });
      writeFileSync(join(target, f), readFileSync(join(source, f)));
    }
    console.log(`copied ${files.length} presets to ${target}`);
  }
}
