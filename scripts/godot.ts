/**
 * Run Godot 4.5 headless for the parity and GDScript tests.
 *
 * In the RONIN workspace, source tools/env.sh first: Godot then runs through tools/godot-iso.sh
 * ($GODOT_ISO), which keeps its settings and caches inside the project. Elsewhere set GODOT to a
 * Godot 4.5 binary.
 */
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const GODOT_TIMEOUT_MS = 30 * 60 * 1000;

/** Run Godot with the given arguments in a project folder (godot/ unless another is given). */
export function runGodot(godotArgs: string[], cwd: string = join(ROOT, "godot")): { status: number | null; output: string } {
  const iso = process.env.GODOT_ISO;
  const bash = process.env.RONIN_BASH ?? "C:/Program Files/Git/bin/bash.exe";
  // A script error in a headless Godot run can leave its main loop spinning: never wait forever.
  const options = {
    cwd,
    encoding: "utf8" as const,
    maxBuffer: 64 * 1024 * 1024,
    timeout: GODOT_TIMEOUT_MS,
    killSignal: "SIGKILL" as const,
  };
  let result;
  if (iso) {
    result = spawnSync(bash, [iso, ...godotArgs], options);
  } else if (process.env.GODOT) {
    result = spawnSync(process.env.GODOT, godotArgs, options);
  } else {
    console.error("Set GODOT_ISO (RONIN workspace: source tools/env.sh) or GODOT (path to a Godot 4.5 binary).");
    process.exit(2);
  }
  return { status: result.status, output: (result.stdout ?? "") + (result.stderr ?? "") };
}
