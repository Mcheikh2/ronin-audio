/**
 * Browser end-to-end test of the built web tool (run "npm run build" first).
 *
 * Starts "ronin-audio serve" on 127.0.0.1:47343, drives the installed Google Chrome (playwright-core,
 * headless, --mute-audio) and checks: a parameter changed with the keyboard, playback, WAV export
 * decoded and compared bit for bit with the Node renderer, preset save/open, seeded randomise equal to
 * the CLI's generator, a hostile preset file shown as plain text, visible keyboard focus, no console
 * errors and no Content-Security-Policy violations.
 */
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { chromium, type Browser, type Page } from "playwright-core";
import { canonicalJson, decodeWav, generatePreset, int16Samples, parsePresetText, render, toInt16 } from "../../src/core/index.ts";
import { ROOT, scratchDir } from "../helpers.ts";

const PORT = 47343;
const URL_BASE = `http://127.0.0.1:${PORT}/`;
const CHROME = [process.env.CHROME_PATH, "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe", "/usr/bin/google-chrome"].find(
  (p) => p && existsSync(p),
);

const { dir, cleanup } = scratchDir("ui");
let server: ChildProcess;
let browser: Browser;
let page: Page;
const consoleErrors: string[] = [];

before(async () => {
  assert.ok(existsSync(join(ROOT, "dist-app", "index.html")), 'dist-app/ is missing: run "npm run build" first');
  assert.ok(CHROME, "Google Chrome not found: set CHROME_PATH");
  // Keep the browser's temporary profile and downloads inside the project.
  const tmp = join(dir, "tmp");
  mkdirSync(tmp, { recursive: true });
  process.env.TEMP = tmp;
  process.env.TMP = tmp;
  process.env.TMPDIR = tmp;
  server = spawn(process.execPath, [join(ROOT, "src/cli/main.ts"), "serve", "--port", String(PORT)], { stdio: ["ignore", "pipe", "pipe"] });
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("server did not start")), 15000);
    server.stdout!.on("data", (d: Buffer) => {
      if (d.toString().includes("web tool")) {
        clearTimeout(timer);
        resolve();
      }
    });
    server.on("exit", (code) => reject(new Error(`server exited with ${code}`)));
  });
  browser = await chromium.launch({ executablePath: CHROME!, headless: true, args: ["--mute-audio"], downloadsPath: join(dir, "downloads") });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  page = await context.newPage();
  await page.addInitScript(() => {
    const w = window as unknown as { __csp: string[] };
    w.__csp = [];
    document.addEventListener("securitypolicyviolation", (e) => w.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  page.on("console", (m) => {
    if (m.type() === "error") consoleErrors.push(m.text());
  });
  page.on("pageerror", (e) => consoleErrors.push(e.message));
  await page.goto(URL_BASE, { waitUntil: "load" });
  await page.waitForSelector("body[data-ready=true]", { timeout: 30000 });
});

after(async () => {
  await browser?.close();
  server?.kill();
  cleanup();
});

const renderCount = async (): Promise<number> => Number(await page.getAttribute("body", "data-render-count"));

async function waitForRenderAfter(count: number): Promise<void> {
  await page.waitForFunction((n) => Number(document.body.dataset.renderCount) > n, count, { timeout: 15000 });
}

async function downloadVia(selector: string): Promise<Buffer> {
  const [download] = await Promise.all([page.waitForEvent("download"), page.click(selector)]);
  const target = join(dir, "dl-" + Date.now() + "-" + download.suggestedFilename());
  await download.saveAs(target);
  return readFileSync(target);
}

async function currentPreset(): Promise<ReturnType<typeof parsePresetText>> {
  return parsePresetText((await downloadVia("[data-action=save]")).toString("utf8"));
}

test("loads with the first laser preset and measures it", async () => {
  assert.equal(await page.inputValue('input[aria-label="Preset name"]'), "Coil Snap");
  const loud = await page.textContent(".readouts");
  assert.match(loud ?? "", /-18\.0\s*LUFS/);
});

test("buttons with a shortcut are named by their label, not by the key hint drawn on them", async () => {
  // 0.1.0 read the hints into the names ("PlaySPACE", "Export WAVE", "MutateM"); found by the review.
  for (const [action, name, keys] of [
    ["play", "Play", "Space"],
    ["export", "Export WAV", "E"],
    ["mutate", "Mutate", "M"],
    ["generate", "Generate Laser", "R"],
  ] as const) {
    assert.equal(await page.getAttribute(`[data-action=${action}]`, "aria-keyshortcuts"), keys);
    assert.equal(await page.getByRole("button", { name, exact: true }).count(), 1, `the ${action} button is named "${name}"`);
  }
});

test("a parameter changed with the keyboard re-renders the sound", async () => {
  const freq = page.locator('[role=slider][aria-label="Frequency"]');
  const before = Number(await freq.getAttribute("aria-valuenow"));
  const count = await renderCount();
  await freq.focus();
  for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowUp");
  await page.keyboard.press("PageUp");
  await waitForRenderAfter(count);
  const after = Number(await freq.getAttribute("aria-valuenow"));
  assert.ok(after > before, `frequency ${before} -> ${after}`);
  const outline = await freq.evaluate((el) => getComputedStyle(el).outlineStyle);
  assert.notEqual(outline, "none", "keyboard focus must be visible");
  const parsed = await currentPreset();
  assert.ok(parsed.ok);
  if (parsed.ok) assert.equal(parsed.preset.voices[0]!.freq, after);
});

test("play starts and stops", async () => {
  await page.click("[data-action=play]");
  await page.waitForSelector("body[data-playing=true]", { timeout: 5000 });
  await page.click("[data-action=play]");
  await page.waitForSelector("body[data-playing=false]", { timeout: 5000 });
});

test("the exported WAV is the Node render of the same preset, bit for bit, at 48 and 44.1 kHz", async () => {
  for (const rate of [48000, 44100]) {
    const count = await renderCount();
    await page.click(`.seg button[data-value="${rate}"]`);
    if (rate === 44100) await waitForRenderAfter(count);
    const parsed = await currentPreset();
    assert.ok(parsed.ok);
    if (!parsed.ok) return;
    const wav = await downloadVia("[data-action=export]");
    const decoded = decodeWav(wav);
    assert.equal(decoded.sampleRate, rate);
    assert.equal(decoded.bitsPerSample, 16);
    assert.equal(decoded.channels, 1);
    const ints = int16Samples(wav);
    const expected = render(parsed.preset, rate);
    assert.equal(ints.length, expected.samples.length);
    let differing = 0;
    for (let i = 0; i < ints.length; i++) if (ints[i] !== toInt16(expected.samples[i]!)) differing++;
    assert.equal(differing, 0, `${differing} samples differ between Chrome and Node at ${rate} Hz`);
  }
});

test("randomise with a seed gives the CLI generator's preset", async () => {
  await page.click("[data-category=explosion]");
  await page.fill('input[aria-label="Generator seed"]', "777");
  const count = await renderCount();
  await page.click("[data-action=generate]");
  await waitForRenderAfter(count);
  const parsed = await currentPreset();
  assert.ok(parsed.ok);
  if (parsed.ok) assert.equal(canonicalJson(parsed.preset), canonicalJson(generatePreset("explosion", 777)));
  const count2 = await renderCount();
  await page.click("[data-action=mutate]");
  await waitForRenderAfter(count2);
  const mutated = await currentPreset();
  assert.ok(mutated.ok);
  if (mutated.ok) assert.notEqual(canonicalJson(mutated.preset), canonicalJson(generatePreset("explosion", 777)));
  await page.keyboard.press("Control+z");
  const undone = await currentPreset();
  assert.ok(undone.ok);
  if (undone.ok) assert.equal(canonicalJson(undone.preset), canonicalJson(generatePreset("explosion", 777)));
});

test("opening a preset file loads it; a hostile file is refused and shown as plain text", async () => {
  const good = join(dir, "good.json");
  writeFileSync(good, readFileSync(join(ROOT, "presets/pickup/coin-bright.json")));
  await page.setInputFiles("input[type=file]", good);
  await page.waitForFunction(() => (document.querySelector('input[aria-label="Preset name"]') as HTMLInputElement).value === "Coin Bright");

  const evil = join(dir, "evil.json");
  writeFileSync(
    evil,
    JSON.stringify({ format: "ronin-audio-preset", version: 1, name: '<img src=x onerror="window.__pwned=1">', voices: [{ freq: 1e999 }], "<b>bold</b>": 1 }),
  );
  await page.setInputFiles("input[type=file]", evil);
  await page.waitForSelector(".alert:not([hidden])");
  const text = await page.textContent(".alert");
  assert.match(text ?? "", /unknown key/);
  assert.match(text ?? "", /<b>bold<\/b>/, "the key is shown as text, not markup");
  assert.equal(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned), undefined);
  assert.equal(await page.locator(".alert img, .alert b").count(), 0);
  assert.equal(await page.inputValue('input[aria-label="Preset name"]'), "Coin Bright", "a refused file must not replace the preset");
  await page.click(".alert button");

  const big = join(dir, "big.json");
  writeFileSync(big, " ".repeat(70 * 1024));
  await page.setInputFiles("input[type=file]", big);
  await page.waitForSelector(".alert:not([hidden])");
  assert.match((await page.textContent(".alert")) ?? "", /larger than 65536 bytes/);
});

test("a preset file dropped on the window is opened", async () => {
  const text = readFileSync(join(ROOT, "presets/jump/spring-hop.json"), "utf8");
  const count = await renderCount();
  await page.evaluate((json) => {
    const data = new DataTransfer();
    data.items.add(new File([json], "spring-hop.json", { type: "application/json" }));
    window.dispatchEvent(new DragEvent("dragover", { dataTransfer: data, bubbles: true, cancelable: true }));
    document.body.dispatchEvent(new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true }));
  }, text);
  await waitForRenderAfter(count);
  assert.equal(await page.inputValue('input[aria-label="Preset name"]'), "Spring Hop");
});

test("a damaged or hostile saved session is ignored and the tool starts clean", async () => {
  const hostile = JSON.stringify({
    preset: JSON.stringify({ format: "ronin-audio-preset", version: 1, name: '<img src=x onerror="window.__pwned=2">', voices: [{ freq: 1e9 }] }),
    sampleRate: 1,
    category: "__proto__",
    selectedId: "../../etc/passwd",
  });
  for (const stored of ["{not json", hostile, JSON.stringify({ preset: 42 })]) {
    await page.evaluate((value) => localStorage.setItem("ronin-audio.session.v1", value), stored);
    await page.goto(URL_BASE, { waitUntil: "load" });
    await page.waitForSelector("body[data-ready=true]", { timeout: 30000 });
    assert.equal(await page.inputValue('input[aria-label="Preset name"]'), "Coil Snap", `restored from ${stored.slice(0, 20)}`);
    assert.equal(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned), undefined);
    assert.equal(await page.locator(".alert:not([hidden])").count(), 0);
  }
});

test("the preset list shows the length the Length readout shows (Body Blow: 181 ms, not 180 ms)", async () => {
  await page.click('button[data-category="hit"]');
  const before = await renderCount();
  await page.click('li[data-id="hit/body-blow"]');
  await waitForRenderAfter(before);
  const listed = (await page.textContent('li[data-id="hit/body-blow"] .meta'))?.trim();
  const cells = await page.$$eval(".readout-cell", (els) => els.map((e) => [e.querySelector(".readout-label")?.textContent, e.querySelector(".readout-value")?.textContent]));
  const length = cells.find(([label]) => label === "Length")?.[1] ?? "";
  assert.equal(listed, "181 ms");
  assert.equal(length.replace(/\s+/g, " ").replace(/(\d)(ms|s)$/, "$1 $2"), listed);
  const dc = cells.find(([label]) => label === "DC offset")?.[1] ?? "";
  assert.doesNotMatch(dc, /^-0\.00/, "a DC offset that rounds to zero has no minus sign");
  // A click in the list also plays the preset: stop it.
  if ((await page.getAttribute("[data-action=play]", "aria-pressed")) === "true") await page.click("[data-action=play]");
});

test("no console errors and no Content-Security-Policy violations", async () => {
  const csp = await page.evaluate(() => (window as unknown as { __csp: string[] }).__csp);
  assert.deepEqual(csp, []);
  assert.deepEqual(consoleErrors, []);
});
