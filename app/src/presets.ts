/** The bundled presets (presets/<category>/<name>.json), parsed with the same validator as the CLI. */
import { parsePresetText, type Category, type Preset } from "../../src/core/index.ts";

export interface Bundled {
  id: string;
  preset: Preset;
}

const files = import.meta.glob("../../presets/**/*.json", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

export const BUNDLED: Bundled[] = Object.entries(files)
  .sort(([a], [b]) => a.localeCompare(b))
  .flatMap(([path, text]) => {
    const parsed = parsePresetText(text);
    if (!parsed.ok) {
      console.warn(`skipping ${path}: ${parsed.errors.join("; ")}`);
      return [];
    }
    return [{ id: path.replace(/^.*presets\//, "").replace(/\.json$/, ""), preset: parsed.preset }];
  });

export function inCategory(category: Category): Bundled[] {
  return BUNDLED.filter((b) => b.preset.category === category);
}
