/**
 * GDScript unit tests (godot/tests/run_tests.gd), run headless.
 *
 *   node scripts/godot-tests.ts
 *
 * Exit code: Godot's (0 when every test passed). Errors printed by deliberate refusals inside the tests
 * are expected; the summary line at the end is what counts.
 */
import { runGodot } from "./godot.ts";

const run = runGodot(["--headless", "--quit-after", "3000", "--path", ".", "-s", "res://tests/run_tests.gd"]);
process.stdout.write(run.output);
const passed = run.status === 0 && /\b\d+ passed, 0 failed\b/.test(run.output);
if (!passed) console.error(`GDScript tests failed (exit ${run.status})`);
process.exit(passed ? 0 : 1);
