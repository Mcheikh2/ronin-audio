/**
 * Start-up, throughput and memory measurements quoted in docs/PERFORMANCE.md. Run "npm run build" first;
 * needs Google Chrome (set CHROME_PATH if it is not in the usual place). Writes docs/performance.json.
 *
 *   node scripts/perf.ts
 *
 * 1. CLI start-up: `node dist/cli/main.js --version` (built) and `node src/cli/main.ts --version` (from
 *    source, Node strips the types), 15 runs each, median wall time of the whole process.
 * 2. CLI batch: `node dist/cli/main.js batch presets --out <scratch> --rate 44100 --force`, 5 runs,
 *    median wall time, and the peak resident memory of the process (process.resourceUsage().maxRSS,
 *    read by a --import hook when the process exits). For scale, the same measure of a Node process that
 *    only loads the built core (dist/core/index.js), largest of 5 runs.
 * 3. Web tool: "ronin-audio serve" on 127.0.0.1:47344 and headless Chrome. Five page loads, each in a
 *    fresh browser context (empty cache): time from navigation to the first finished render (the app's
 *    performance mark), the worker's render time, and the page's JS heap (Chrome DevTools Protocol
 *    Performance.getMetrics). Once with the default preset, once with the longest preset (Ocean Swell).
 * 4. Bundle: raw and gzip size of every file in dist-app/.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { arch, cpus, platform, release } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { chromium } from "playwright-core";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const scratch = join(root, "scratch", "perf");
const PORT = 47344;
const CHROME = [process.env.CHROME_PATH, "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe", "/usr/bin/google-chrome"].find(
  (p) => p && existsSync(p),
);
const RSS_HOOK = "data:text/javascript,process.on('exit',()=>process.stderr.write('maxRSS='+process.resourceUsage().maxRSS+'\\n'))";

for (const needed of ["dist/cli/main.js", "dist-app/index.html"]) {
  if (!existsSync(join(root, needed))) {
    console.error(`${needed} is missing: run "npm run build" first`);
    process.exit(1);
  }
}
if (!CHROME) {
  console.error("Google Chrome not found: set CHROME_PATH");
  process.exit(1);
}
rmSync(scratch, { recursive: true, force: true });
mkdirSync(scratch, { recursive: true });

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
};
const round = (x: number, digits = 1): number => Number(x.toFixed(digits));

function timeRun(args: string[]): { ms: number; stderr: string } {
  const t0 = performance.now();
  const run = spawnSync(process.execPath, args, { cwd: root, encoding: "utf8" });
  const ms = performance.now() - t0;
  if (run.status !== 0) throw new Error(`node ${args.join(" ")} exited with ${run.status}: ${run.stderr}`);
  return { ms, stderr: run.stderr };
}

// 1. CLI start-up
const startup: Record<string, number> = {};
for (const [label, entry] of [["built", "dist/cli/main.js"], ["source", "src/cli/main.ts"]] as const) {
  timeRun([entry, "--version"]);
  const times = Array.from({ length: 15 }, () => timeRun([entry, "--version"]).ms);
  startup[label] = round(median(times));
}

// 2. CLI batch
const batchOut = join(scratch, "batch");
const batchTimes: number[] = [];
let batchRssKb = 0;
for (let i = 0; i < 5; i++) {
  const run = timeRun(["--import", RSS_HOOK, "dist/cli/main.js", "batch", "presets", "--out", batchOut, "--rate", "44100", "--force", "--quiet"]);
  batchTimes.push(run.ms);
  const rss = /maxRSS=(\d+)/.exec(run.stderr);
  if (rss) batchRssKb = Math.max(batchRssKb, Number(rss[1]));
}
const manifest = JSON.parse(readFileSync(join(batchOut, "manifest.json"), "utf8")) as { items: { seconds: number }[] };
const batchAudio = manifest.items.reduce((s, it) => s + it.seconds, 0);
let baselineRssKb = 0;
for (let i = 0; i < 5; i++) {
  const run = timeRun(["--import", RSS_HOOK, "--input-type=module", "-e", "await import('./dist/core/index.js')"]);
  const rss = /maxRSS=(\d+)/.exec(run.stderr);
  if (rss) baselineRssKb = Math.max(baselineRssKb, Number(rss[1]));
}

// 3. Web tool
const tmp = join(scratch, "chrome-tmp");
mkdirSync(tmp, { recursive: true });
process.env.TEMP = tmp;
process.env.TMP = tmp;
process.env.TMPDIR = tmp;
const server: ChildProcess = spawn(process.execPath, [join(root, "src/cli/main.ts"), "serve", "--port", String(PORT)], { stdio: ["ignore", "pipe", "pipe"] });
await new Promise<void>((resolveStart, reject) => {
  const timer = setTimeout(() => reject(new Error("server did not start")), 15000);
  server.stdout!.on("data", (d: Buffer) => {
    if (d.toString().includes("web tool")) {
      clearTimeout(timer);
      resolveStart();
    }
  });
  server.on("exit", (code) => reject(new Error(`server exited with ${code}`)));
});
const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ["--mute-audio"] });
interface Load {
  firstRenderMs: number;
  workerRenderMs: number;
  jsHeapMb: number;
}
async function load(query: string): Promise<Load> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Performance.enable");
  await page.goto(`http://127.0.0.1:${PORT}/${query}`, { waitUntil: "load" });
  await page.waitForSelector("body[data-ready=true]", { timeout: 30000 });
  const firstRenderMs = await page.evaluate(() => performance.getEntriesByName("ronin-audio:first-render")[0]?.startTime ?? NaN);
  const workerRenderMs = Number(await page.getAttribute("body", "data-render-ms"));
  const { metrics } = (await cdp.send("Performance.getMetrics")) as { metrics: { name: string; value: number }[] };
  const heap = metrics.find((m) => m.name === "JSHeapUsedSize")?.value ?? NaN;
  await context.close();
  return { firstRenderMs, workerRenderMs, jsHeapMb: heap / 2 ** 20 };
}
const web: Record<string, { firstRenderMs: number; workerRenderMs: number; jsHeapMb: number; loads: number }> = {};
try {
  for (const [label, query] of [["default preset", "?mute=1"], ["ocean swell (5.0 s loop)", "?mute=1&preset=ambience/ocean-swell"]] as const) {
    await load(query);
    const loads: Load[] = [];
    for (let i = 0; i < 5; i++) loads.push(await load(query));
    web[label] = {
      firstRenderMs: round(median(loads.map((l) => l.firstRenderMs))),
      workerRenderMs: round(median(loads.map((l) => l.workerRenderMs))),
      jsHeapMb: round(median(loads.map((l) => l.jsHeapMb))),
      loads: loads.length,
    };
  }
} finally {
  await browser.close();
  server.kill();
}

// 4. Bundle
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}
const bundle = files(join(root, "dist-app"))
  .map((p) => {
    const bytes = readFileSync(p);
    return { file: relative(join(root, "dist-app"), p).replace(/\\/g, "/"), bytes: bytes.length, gzipBytes: gzipSync(bytes, { level: 9 }).length };
  })
  .sort((a, b) => a.file.localeCompare(b.file));
const total = bundle.reduce((s, f) => ({ bytes: s.bytes + f.bytes, gzipBytes: s.gzipBytes + f.gzipBytes }), { bytes: 0, gzipBytes: 0 });

const report = {
  date: new Date().toISOString().slice(0, 10),
  environment: { node: process.version, os: `${platform()} ${release()} ${arch()}`, cpu: cpus()[0]?.model.trim() ?? "unknown", chrome: browser.version() },
  cliStartupMedianMs: startup,
  cliBatch: { presets: manifest.items.length, audioSeconds: round(batchAudio, 2), sampleRate: 44100, runs: batchTimes.length, medianWallMs: round(median(batchTimes)), peakRssMb: round(batchRssKb / 1024), nodeWithCoreRssMb: round(baselineRssKb / 1024) },
  web,
  bundle: { files: bundle, total },
};
writeFileSync(join(root, "docs", "performance.json"), JSON.stringify(report, null, 2) + "\n");
rmSync(scratch, { recursive: true, force: true });

console.log(`CLI start-up (median of 15): built ${startup.built} ms, from source ${startup.source} ms`);
console.log(`CLI batch of ${report.cliBatch.presets} presets (${report.cliBatch.audioSeconds} s of audio at 44100 Hz): median ${report.cliBatch.medianWallMs} ms wall, peak RSS ${report.cliBatch.peakRssMb} MB (Node with the core loaded: ${report.cliBatch.nodeWithCoreRssMb} MB)`);
for (const [label, w] of Object.entries(web)) {
  console.log(`web, ${label}: first render ${w.firstRenderMs} ms after navigation, worker render ${w.workerRenderMs} ms, JS heap ${w.jsHeapMb} MB (median of ${w.loads} loads)`);
}
console.log(`dist-app: ${bundle.length} files, ${(total.bytes / 1024).toFixed(1)} KiB, ${(total.gzipBytes / 1024).toFixed(1)} KiB gzipped`);
console.log("wrote docs/performance.json");
