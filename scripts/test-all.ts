/**
 * Runs every check in order and saves the whole output to tests/last-run.txt:
 * typecheck, unit + CLI tests, the browser test, the GDScript tests, the render parity test and the
 * validator parity test.
 *
 *   npm run test:all            (needs Chrome, and Godot 4.5 as for npm run parity)
 *
 * Each step runs even if an earlier one failed. The summary at the end of the file gives each step's
 * exit code, time and counts, read from the runners' own output. Exit code 0 only if every step passed.
 */
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { arch, platform, release } from "node:os";
import { ROOT } from "./godot.ts";

const STEPS: [name: string, script: string][] = [
  ["typecheck", "typecheck"],
  ["unit and CLI tests", "test"],
  ["browser test", "test:ui"],
  ["GDScript tests", "test:godot"],
  ["parity", "parity"],
  ["validator parity", "parity:validator"],
];

const git = (args: string[]): string => {
  const r = spawnSync("git", args, { cwd: ROOT, encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : "unknown";
};

const started = new Date();
const commit = git(["rev-parse", "--short", "HEAD"]);
// Outside a git checkout (an unpacked source zip) there is no commit and nothing to call uncommitted.
const inGit = commit !== "unknown";
const dirty = inGit && git(["status", "--porcelain"]) !== "";
const lines: string[] = [
  "Ronin Audio: full test run (npm run test:all)",
  `started: ${started.toISOString()}`,
  `commit: ${inGit ? commit : "none (not a git checkout)"}${dirty ? " plus uncommitted changes" : ""}`,
  `node: ${process.version}, ${platform()} ${release()} ${arch()}`,
  "",
];
const summary: string[] = [];
let failed = false;

for (const [name, script] of STEPS) {
  const t0 = performance.now();
  const r = spawnSync("npm", ["run", script], {
    cwd: ROOT,
    encoding: "utf8",
    shell: true,
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, FORCE_COLOR: "0", NO_COLOR: "1" },
  });
  const seconds = (performance.now() - t0) / 1000;
  const output = ((r.stdout ?? "") + (r.stderr ?? "")).replace(/\x1b\[[0-9;]*m/g, "");
  lines.push(`======== ${name}: npm run ${script}`, output.trimEnd(), "");
  const counts: string[] = [];
  const pass = output.match(/^ℹ pass (\d+)\r?$/m);
  const fail = output.match(/^ℹ fail (\d+)\r?$/m);
  if (pass && fail) counts.push(`${pass[1]} passed, ${fail[1]} failed`);
  for (const m of output.matchAll(/^(\d+) passed, (\d+) failed\r?$/gm)) counts.push(`${m[1]} passed, ${m[2]} failed`);
  const f64 = output.match(/float64 samples bit-identical: (\d+\/\d+)/);
  const pcm = output.match(/16-bit PCM identical: (\d+\/\d+)/);
  if (f64 && pcm) counts.push(`float64 identical ${f64[1]}, PCM identical ${pcm[1]}`);
  const decisions = output.match(/^decisions agree: (\d+\/\d+)\r?$/m);
  const presets = output.match(/^accepted by both, normalised presets identical: (\d+\/\d+)\r?$/m);
  if (decisions && presets) counts.push(`decisions agree ${decisions[1]}, accepted presets identical ${presets[1]}`);
  const ok = r.status === 0;
  failed ||= !ok;
  summary.push(`${ok ? "ok  " : "FAIL"} ${name.padEnd(20)} exit ${r.status}  ${seconds.toFixed(1).padStart(6)} s  ${counts.join("; ")}`);
  console.log(summary.at(-1));
}

lines.push("======== summary", ...summary, "", `finished: ${new Date().toISOString()}`, failed ? "RESULT: FAILED" : "RESULT: ALL PASSED", "");
writeFileSync(join(ROOT, "tests/last-run.txt"), lines.join("\n"));
console.log(`written to tests/last-run.txt: ${failed ? "FAILED" : "all passed"}`);
process.exit(failed ? 1 : 0);
