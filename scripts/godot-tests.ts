/**
 * GDScript tests, run headless: the runtime's unit tests (godot/tests/run_tests.gd) and the demo scene
 * driven by input events (godot/tests/demo_test.gd).
 *
 *   node scripts/godot-tests.ts
 *
 * The project is imported first (`--import`), so a fresh clone has the demo's fonts ready.
 *
 * Exit code 0 when both pass. Errors printed by deliberate refusals inside the unit tests are expected;
 * the summary line at the end of each run is what counts.
 */
import { runGodot } from "./godot.ts";

console.log("== import");
const imported = runGodot(["--headless", "--path", ".", "--import"]);
if (imported.status !== 0) {
  process.stdout.write(imported.output);
  console.error(`godot --import failed (exit ${imported.status})`);
  process.exit(1);
}

let ok = true;
for (const script of ["res://tests/run_tests.gd", "res://tests/demo_test.gd"]) {
  console.log(`== ${script}`);
  const run = runGodot(["--headless", "--quit-after", "30000", "--path", ".", "-s", script]);
  process.stdout.write(run.output);
  const passed = run.status === 0 && /\b\d+ passed, 0 failed\b/.test(run.output);
  if (!passed) console.error(`${script} failed (exit ${run.status})`);
  ok &&= passed;
}
process.exit(ok ? 0 : 1);
