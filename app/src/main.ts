/**
 * Ronin Audio web tool: edit a preset, hear it, see it, export it.
 * Every sound is rendered in a worker by the deterministic core, so a WAV exported here is bit for bit
 * the file the CLI writes for the same preset and sample rate.
 */
import "@fontsource/barlow-semi-condensed/400.css";
import "@fontsource/barlow-semi-condensed/500.css";
import "@fontsource/barlow-semi-condensed/600.css";
import "@fontsource/barlow-semi-condensed/700.css";
import "./style.css";
import {
  canonicalJson,
  CATEGORIES,
  clonePreset,
  defaultPreset,
  encodeWav,
  fieldAt,
  generatePreset,
  GENERATOR_CATEGORIES,
  getAt,
  MAX_PRESET_BYTES,
  MAX_VOICES,
  mutatePreset,
  parsePreset,
  parsePresetText,
  presetToJson,
  setAt,
  slug,
  VERSION,
  type Category,
  type IntField,
  type NumberField,
  type Preset,
} from "../../src/core/index.ts";
import { el, fader, formatValue, knob, segmented, toggle, type ChoiceControl, type SliderControl, type ToggleControl } from "./controls.ts";
import { Player } from "./player.ts";
import { BUNDLED, inCategory } from "./presets.ts";
import { Renderer, type RenderResult } from "./renderer.ts";
import { Scope, SpectrumView } from "./views.ts";

type Path = (string | number)[];
type GenCategory = (typeof GENERATOR_CATEGORIES)[number];

const query = new URLSearchParams(location.search);
const MUTED = query.get("mute") === "1";
const SESSION_KEY = "ronin-audio.session.v1";

const CATEGORY_NAMES: Record<string, string> = {
  hit: "Hit",
  jump: "Jump",
  pickup: "Pickup",
  laser: "Laser",
  explosion: "Explosion",
  ui: "UI click",
  footstep: "Footstep",
  ambience: "Ambience",
  other: "Other",
};

// ---------------------------------------------------------------- state

const state = {
  preset: defaultPreset(),
  sampleRate: 48000 as 44100 | 48000,
  page: "v0" as string, // v0..v2, fx, master
  category: "laser" as GenCategory,
  selectedId: null as string | null,
  genSeed: 1,
  mutateSeed: 1,
  mutateAmount: 0.15,
  mutateBase: null as string | null,
  loopPlayback: true,
  renders: 0,
};

const undoStack: string[] = [];
const redoStack: string[] = [];
let lastEdit = 0;

function voiceIndex(): number {
  return state.page.startsWith("v") ? Number(state.page.slice(1)) : 0;
}

// ---------------------------------------------------------------- render + playback

const scopeHost = el("div", { class: "screen-wrap" });
const specHost = el("div", { class: "screen-wrap" });
const scope = new Scope(scopeHost);
const spectrumView = new SpectrumView(specHost);
const live = el("div", { class: "visually-hidden", "aria-live": "polite" });
const readoutValues = new Map<string, HTMLElement>();

const renderer = new Renderer(showResult, (message) => showAlert("Render failed", [message]));
const player = new Player(MUTED, () => {
  playButton.setAttribute("aria-pressed", "false");
  playLabel.textContent = "Play";
  document.body.dataset.playing = "false";
  scope.playhead(null);
});

function requestRender(): void {
  renderer.request(state.preset, state.sampleRate);
}

function showResult(r: RenderResult): void {
  state.renders++;
  scope.show({ samples: r.samples, sampleRate: r.sampleRate, loop: r.loop });
  spectrumView.show(r.spectrum, r.spectrogram, r.sampleRate, r.samples.length / r.sampleRate);
  const s = r.stats;
  setReadout("length", s.seconds < 1 ? (s.seconds * 1000).toFixed(0) : s.seconds.toFixed(3), s.seconds < 1 ? "ms" : "s");
  setReadout("peak", Number.isFinite(s.peakDbfs) ? s.peakDbfs.toFixed(1) : "-inf", "dBFS");
  setReadout("loudness", Number.isFinite(s.loudnessLufs) ? s.loudnessLufs.toFixed(1) : "-inf", "LUFS");
  setReadout("dc", (s.dc * 1000).toFixed(2), "x10⁻³");
  setReadout("gain", (20 * Math.log10(r.normGain)).toFixed(1), "dB");
  setReadout("render", r.renderMs < 10 ? r.renderMs.toFixed(1) : r.renderMs.toFixed(0), "ms");
  setReadout("samples", String(s.samples), r.loop ? "loop" : "");
  scopeAside.textContent = `${(r.sampleRate / 1000).toFixed(1)} kHz · 16-bit export · ${r.loop ? "seamless loop" : "one-shot"}`;
  document.body.dataset.renderCount = String(state.renders);
  document.body.dataset.renderMs = r.renderMs.toFixed(2);
  // Read by scripts/perf.ts: time from navigation to the first finished render.
  if (state.renders === 1) performance.mark("ronin-audio:first-render");
  document.body.dataset.ready = "true";
  app.setAttribute("aria-busy", "false");
  live.textContent = `${state.preset.name}: ${s.seconds.toFixed(2)} seconds, ${Number.isFinite(s.loudnessLufs) ? s.loudnessLufs.toFixed(1) : "silent"} LUFS`;
}

function setReadout(key: string, value: string, unit: string): void {
  const cell = readoutValues.get(key);
  if (!cell) return;
  cell.textContent = value;
  if (unit) cell.append(el("small", { text: unit }));
}

async function play(): Promise<void> {
  await renderer.idle();
  const r = renderer.latest;
  if (!r) return;
  await player.play(r.samples, r.sampleRate, r.loop !== null && state.loopPlayback);
  playButton.setAttribute("aria-pressed", "true");
  playLabel.textContent = "Stop";
  document.body.dataset.playing = "true";
  const tick = (): void => {
    const pos = player.position();
    if (pos === null) return;
    scope.playhead(pos);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

function togglePlay(): void {
  if (player.playing) player.stop();
  else void play();
}

// ---------------------------------------------------------------- preset changes

/** Replace the preset. kind "edit" merges quick successive edits into one undo step. */
function applyPreset(next: Preset, kind: "edit" | "step" | "none" = "step"): void {
  const before = canonicalJson(state.preset);
  const after = canonicalJson(next);
  if (before === after) return;
  const now = performance.now();
  if (kind === "step" || (kind === "edit" && now - lastEdit > 700)) {
    undoStack.push(before);
    if (undoStack.length > 200) undoStack.shift();
    redoStack.length = 0;
  }
  if (kind === "edit") lastEdit = now;
  else lastEdit = 0;
  state.preset = next;
  if (voiceIndex() >= next.voices.length) state.page = "v0";
  refreshAll();
  requestRender();
  saveSession();
}

/** Set one value; the result goes through the validator, which snaps it like a saved preset. */
function edit(path: Path, value: unknown): void {
  const draft = clonePreset(state.preset);
  setAt(draft, path, value);
  const parsed = parsePreset(draft);
  if (!parsed.ok) {
    showAlert("That value was not accepted", parsed.errors);
    refreshAll();
    return;
  }
  applyPreset(parsed.preset, "edit");
}

function undo(): void {
  const prev = undoStack.pop();
  if (!prev) return;
  redoStack.push(canonicalJson(state.preset));
  const parsed = parsePresetText(prev);
  if (parsed.ok) {
    state.preset = parsed.preset;
    lastEdit = 0;
    refreshAll();
    requestRender();
    saveSession();
  }
}

function redo(): void {
  const next = redoStack.pop();
  if (!next) return;
  undoStack.push(canonicalJson(state.preset));
  const parsed = parsePresetText(next);
  if (parsed.ok) {
    state.preset = parsed.preset;
    lastEdit = 0;
    refreshAll();
    requestRender();
    saveSession();
  }
}

function loadBundled(id: string, andPlay: boolean): void {
  const b = BUNDLED.find((x) => x.id === id);
  if (!b) return;
  state.selectedId = id;
  state.mutateBase = null;
  applyPreset(clonePreset(b.preset));
  refreshBrowser();
  if (andPlay) void play();
}

function generate(): void {
  const p = generatePreset(state.category, state.genSeed);
  state.selectedId = null;
  state.mutateBase = null;
  applyPreset(p);
  genNote.textContent = `${CATEGORY_NAMES[state.category]} from seed ${state.genSeed}`;
  refreshBrowser();
  void play();
}

function mutate(): void {
  if (state.mutateBase !== canonicalJson(state.preset)) state.mutateSeed = 1;
  const base = state.preset;
  const m = mutatePreset(base, state.mutateSeed, state.mutateAmount);
  genNote.textContent = `Mutation seed ${state.mutateSeed}, amount ${state.mutateAmount.toFixed(2)}`;
  state.mutateSeed++;
  applyPreset(m);
  state.mutateBase = canonicalJson(m);
  state.selectedId = null;
  refreshBrowser();
  void play();
}

// ---------------------------------------------------------------- files

function download(bytes: Uint8Array | string, name: string, type: string): void {
  const blob = new Blob([bytes as BlobPart], { type });
  const url = URL.createObjectURL(blob);
  const a = el("a", { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

async function exportWav(): Promise<void> {
  await renderer.idle();
  const r = renderer.latest;
  if (!r) return;
  const bytes = encodeWav(r.samples, r.sampleRate, { loop: r.loop });
  download(bytes, `${slug(state.preset.name)}-${r.sampleRate / 1000 === 44.1 ? "44k1" : "48k"}.wav`, "audio/wav");
  live.textContent = `Exported ${bytes.length} bytes`;
}

function savePreset(): void {
  download(presetToJson(state.preset), `${slug(state.preset.name)}.json`, "application/json");
}

async function openFile(file: File): Promise<void> {
  if (file.size > MAX_PRESET_BYTES) {
    showAlert(`${file.name} was not opened`, [`larger than ${MAX_PRESET_BYTES} bytes; a preset is a small JSON file`]);
    return;
  }
  const parsed = parsePresetText(await file.text());
  if (!parsed.ok) {
    showAlert(`${file.name} is not a valid preset`, parsed.errors);
    return;
  }
  hideAlert();
  state.selectedId = null;
  state.mutateBase = null;
  applyPreset(parsed.preset);
  refreshBrowser();
}

// ---------------------------------------------------------------- session

function saveSession(): void {
  try {
    localStorage.setItem(
      SESSION_KEY,
      JSON.stringify({ preset: canonicalJson(state.preset), sampleRate: state.sampleRate, category: state.category, selectedId: state.selectedId }),
    );
  } catch {
    // storage may be disabled; the tool works without it
  }
}

function restoreSession(): boolean {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return false;
    const s = JSON.parse(raw) as { preset?: string; sampleRate?: number; category?: string; selectedId?: string | null };
    const parsed = typeof s.preset === "string" ? parsePresetText(s.preset) : null;
    if (!parsed?.ok) return false;
    state.preset = parsed.preset;
    if (s.sampleRate === 44100 || s.sampleRate === 48000) state.sampleRate = s.sampleRate;
    if ((GENERATOR_CATEGORIES as readonly string[]).includes(s.category ?? "")) state.category = s.category as GenCategory;
    state.selectedId = typeof s.selectedId === "string" && BUNDLED.some((b) => b.id === s.selectedId) ? s.selectedId : null;
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- alert

const alertBox = el("div", { class: "alert", role: "alert", hidden: "" });
const alertTitle = el("h3");
const alertList = el("ul");
const alertClose = el("button", { type: "button", class: "btn small", text: "Dismiss" });
alertClose.addEventListener("click", hideAlert);
alertBox.append(el("div", {}, alertTitle, alertList), alertClose);

function showAlert(title: string, lines: string[]): void {
  alertTitle.textContent = title;
  alertList.replaceChildren(...lines.slice(0, 30).map((l) => el("li", { text: l })));
  alertBox.hidden = false;
}

function hideAlert(): void {
  alertBox.hidden = true;
}

// ---------------------------------------------------------------- controls bound to the preset

interface Bound {
  refresh(): void;
}
const bound: Bound[] = [];

function numberField(path: Path): NumberField | IntField {
  const f = fieldAt(path.map((k) => (typeof k === "number" ? 0 : k)));
  if (!f || (f.kind !== "number" && f.kind !== "int")) throw new Error(`no number field at ${path.join(".")}`);
  return f;
}

type Make = (o: Parameters<typeof knob>[0]) => SliderControl;

interface SliderExtras {
  size?: "small" | "normal" | "large";
  label?: string;
  off?: () => boolean;
  format?: (value: number) => string;
}

function slider(make: Make, pathOf: () => Path, short: string, opts: SliderExtras = {}): HTMLElement {
  const field = numberField(pathOf());
  const c = make({ field, label: opts.label ?? field.label, short, size: opts.size, format: opts.format, onInput: (v) => edit(pathOf(), v) });
  bound.push({
    refresh: () => {
      c.set(getAt(state.preset, pathOf()) as number);
      if (opts.off) c.setDisabled(opts.off());
    },
  });
  return c.root;
}

function choice(pathOf: () => Path, label: string, names: Record<string, string>, off?: () => boolean): HTMLElement {
  const f = fieldAt(pathOf().map((k) => (typeof k === "number" ? 0 : k)));
  if (!f || f.kind !== "enum") throw new Error("not an enum");
  const c: ChoiceControl = segmented(label, f.values, names, (v) => edit(pathOf(), v));
  bound.push({
    refresh: () => {
      c.set(getAt(state.preset, pathOf()) as string);
      if (off) c.setDisabled(off());
    },
  });
  return c.root;
}

function flag(pathOf: () => Path, label: string): HTMLElement {
  const c: ToggleControl = toggle(label, (on) => edit(pathOf(), on));
  bound.push({ refresh: () => c.set(getAt(state.preset, pathOf()) as boolean) });
  return c.root;
}

const v = (...rest: Path): (() => Path) => () => ["voices", voiceIndex(), ...rest];
const voice = () => state.preset.voices[voiceIndex()]!;

function module(title: string, aside: string | null, ...body: HTMLElement[]): HTMLElement {
  const head = el("h2", { class: "module-title" }, title);
  if (aside) head.append(el("span", { class: "aside", text: aside }));
  return el("section", { class: "vmodule" }, head, el("div", { class: "module-body" }, ...body));
}

function group(title: string, ...items: HTMLElement[]): HTMLElement {
  return el("div", { class: "group" }, el("span", { class: "group-title engraved", text: title }), el("div", { class: "group-row" }, ...items));
}

function line(label: string, control: HTMLElement): HTMLElement {
  return el("div", { class: "line" }, el("span", { class: "ctl-label", text: label }), control);
}

// Arpeggio steps: a text field of semitone offsets.
function stepsField(): HTMLElement {
  const input = el("input", { class: "text-input steps-input", type: "text", spellcheck: "false", "aria-label": "Arpeggio steps in semitones, separated by spaces", placeholder: "none, e.g. 0 4 7 12" });
  const apply = (): void => {
    const text = input.value.trim();
    const parts = text === "" ? [] : text.split(/[\s,]+/);
    const values = parts.map(Number);
    if (values.length > 16 || values.some((n) => !Number.isFinite(n) || n < -48 || n > 48)) {
      input.setAttribute("aria-invalid", "true");
      return;
    }
    input.setAttribute("aria-invalid", "false");
    edit(v("arp", "steps")(), values);
  };
  input.addEventListener("change", apply);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") apply();
    e.stopPropagation();
  });
  bound.push({
    refresh: () => {
      if (document.activeElement !== input) input.value = voice().arp.steps.join(" ");
    },
  });
  return input;
}

const WAVE_NAMES = { sine: "Sine", square: "Square", saw: "Saw", triangle: "Tri", noise: "Noise" };
const NOISE_NAMES = { white: "White", pink: "Pink", brown: "Brown", metal: "Metal" };
const FILTER_NAMES = { none: "Off", lowpass: "Low", highpass: "High", bandpass: "Band" };
const NORM_NAMES = { loudness: "Loudness", peak: "Peak", none: "Off" };

function voicePage(): HTMLElement {
  const isNoise = () => voice().wave === "noise";
  const noFilter = () => voice().filter.type === "none";
  const osc = module(
    "Oscillator",
    null,
    el(
      "div",
      { class: "module-body stack" },
      line("Wave", choice(v("wave"), "Waveform", WAVE_NAMES)),
      line("Noise", choice(v("noise"), "Noise colour", NOISE_NAMES, () => !isNoise())),
      el(
        "div",
        { class: "group-row" },
        slider(knob, v("freq"), "Freq", { size: "large" }),
        slider(knob, v("duty"), "Duty", { off: () => voice().wave !== "square" }),
        slider(knob, v("dutySweep"), "Duty swp", { off: () => voice().wave !== "square" }),
        slider(knob, v("gain"), "Level"),
        slider(knob, v("start"), "Start"),
      ),
    ),
  );
  const env = module(
    "Envelope",
    "attack · decay · sustain · hold · release",
    group(
      "Stages",
      slider(fader, v("env", "attack"), "A"),
      slider(fader, v("env", "decay"), "D"),
      slider(fader, v("env", "sustain"), "S", { label: "Sustain level" }),
      slider(fader, v("env", "sustainTime"), "H", { label: "Hold time" }),
      slider(fader, v("env", "release"), "R"),
    ),
    group(
      "Curves",
      slider(knob, v("env", "attackCurve"), "A crv", { size: "small" }),
      slider(knob, v("env", "decayCurve"), "D crv", { size: "small" }),
      slider(knob, v("env", "releaseCurve"), "R crv", { size: "small" }),
    ),
  );
  const pitch = module(
    "Pitch",
    null,
    group("Slide", slider(knob, v("slide", "semitones"), "Amount"), slider(knob, v("slide", "time"), "Time", { label: "Slide time" }), slider(knob, v("slide", "curve"), "Curve", { label: "Slide curve" })),
    group("Vibrato", slider(knob, v("vibrato", "depth"), "Depth"), slider(knob, v("vibrato", "rate"), "Rate"), slider(knob, v("vibrato", "delay"), "Delay")),
  );
  const arp = module(
    "Arpeggio",
    "semitone steps",
    el("div", { class: "module-body stack" }, line("Steps", stepsField()), el("div", { class: "group-row" }, slider(knob, v("arp", "stepTime"), "Step"), flag(v("arp", "loop"), "Loop steps"))),
  );
  const filter = module(
    "Filter",
    "2-pole state variable",
    el(
      "div",
      { class: "module-body stack" },
      line("Type", choice(v("filter", "type"), "Filter type", FILTER_NAMES)),
      el(
        "div",
        { class: "group-row" },
        slider(knob, v("filter", "cutoff"), "Cutoff", { size: "large", off: noFilter }),
        slider(knob, v("filter", "resonance"), "Reso", { off: noFilter }),
        slider(knob, v("filter", "sweep"), "Sweep", { off: noFilter }),
        slider(knob, v("filter", "envAmount"), "Env amt", { off: noFilter }),
      ),
    ),
  );
  return el("div", { class: "page", "data-page": "voice" }, osc, env, pitch, arp, filter);
}

function fxPage(): HTMLElement {
  const p = (...rest: Path): (() => Path) => () => ["fx", ...rest];
  return el(
    "div",
    { class: "page", "data-page": "fx" },
    module("Distortion", "soft clip", slider(knob, p("distortion", "drive"), "Drive"), slider(knob, p("distortion", "mix"), "Mix", { label: "Distortion mix" })),
    module("Bit crusher", null, slider(knob, p("crush", "bits"), "Bits"), slider(knob, p("crush", "downsample"), "Down")),
    module(
      "Delay",
      "skipped for loops",
      slider(knob, p("delay", "time"), "Time", { label: "Delay time", off: () => state.preset.master.loop }),
      slider(knob, p("delay", "feedback"), "Feedback", { off: () => state.preset.master.loop }),
      slider(knob, p("delay", "mix"), "Mix", { label: "Delay mix", off: () => state.preset.master.loop }),
    ),
  );
}

function masterPage(): HTMLElement {
  const p = (...rest: Path): (() => Path) => () => ["master", ...rest];
  const normOff = () => state.preset.master.normalize === "none";
  return el(
    "div",
    { class: "page", "data-page": "master" },
    module(
      "Output",
      "normalised under a peak ceiling",
      el(
        "div",
        { class: "module-body stack" },
        line("Normalise", choice(p("normalize"), "Normalise", NORM_NAMES)),
        el(
          "div",
          { class: "group-row" },
          slider(fader, p("gain"), "Gain", { label: "Master gain" }),
          slider(knob, p("target"), "Target", {
            off: normOff,
            format: (val) => `${val} ${state.preset.master.normalize === "peak" ? "dBFS" : "LUFS"}`,
          }),
          slider(knob, p("ceiling"), "Ceiling"),
        ),
      ),
    ),
    module("Loop", "equal-power crossfade at the seam", flag(p("loop"), "Seamless loop"), slider(knob, p("crossfade"), "X-fade", { label: "Loop crossfade", off: () => !state.preset.master.loop })),
  );
}

// ---------------------------------------------------------------- layout

const app = document.getElementById("app")!;

// Top bar.
const nameInput = el("input", { class: "text-input name-input", type: "text", maxlength: "64", spellcheck: "false", "aria-label": "Preset name" });
nameInput.addEventListener("change", () => {
  const name = [...nameInput.value].slice(0, 64).join("");
  edit(["name"], name);
});
nameInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") nameInput.blur();
  e.stopPropagation();
});
const categorySelect = el("select", { class: "select", "aria-label": "Preset category" });
for (const c of CATEGORIES) categorySelect.append(el("option", { value: c, text: CATEGORY_NAMES[c] ?? c }));
categorySelect.addEventListener("change", () => edit(["category"], categorySelect.value as Category));
const seedInput = el("input", { class: "text-input seed-input", type: "text", inputmode: "numeric", "aria-label": "Noise seed of the preset" });
seedInput.addEventListener("change", () => {
  const n = Number(seedInput.value);
  if (/^\d{1,10}$/.test(seedInput.value.trim()) && n <= 4294967295) {
    seedInput.setAttribute("aria-invalid", "false");
    edit(["seed"], n);
  } else seedInput.setAttribute("aria-invalid", "true");
});
seedInput.addEventListener("keydown", (e) => e.stopPropagation());
bound.push({
  refresh: () => {
    if (document.activeElement !== nameInput) nameInput.value = state.preset.name;
    categorySelect.value = state.preset.category;
    if (document.activeElement !== seedInput) seedInput.value = String(state.preset.seed);
  },
});

const rateSeg = segmented("Sample rate", ["44100", "48000"], { "44100": "44.1 kHz", "48000": "48 kHz" }, (val) => {
  state.sampleRate = Number(val) as 44100 | 48000;
  requestRender();
  saveSession();
});
const playLabel = el("span", { text: "Play" });
const playButton = el("button", { type: "button", class: "btn primary", "aria-pressed": "false", "aria-keyshortcuts": "Space", "data-action": "play" }, playLabel, el("span", { class: "key", "aria-hidden": "true", text: "SPACE" }));
playButton.addEventListener("click", togglePlay);
const loopToggle = toggle("Loop", (on) => {
  state.loopPlayback = on;
});
loopToggle.set(true);
loopToggle.root.setAttribute("aria-label", "Loop playback of looping presets");
const exportButton = el("button", { type: "button", class: "btn", "aria-keyshortcuts": "E", "data-action": "export" }, "Export WAV", el("span", { class: "key", "aria-hidden": "true", text: "E" }));
exportButton.addEventListener("click", () => void exportWav());
const saveButton = el("button", { type: "button", class: "btn small", "data-action": "save", text: "Save" });
saveButton.setAttribute("aria-label", "Save preset as JSON");
saveButton.addEventListener("click", savePreset);
const fileInput = el("input", { type: "file", accept: ".json,application/json", class: "visually-hidden", tabindex: "-1", "aria-hidden": "true" });
fileInput.addEventListener("change", () => {
  const f = fileInput.files?.[0];
  if (f) void openFile(f);
  fileInput.value = "";
});
const openButton = el("button", { type: "button", class: "btn small", "data-action": "open", text: "Open" });
openButton.setAttribute("aria-label", "Open a preset JSON file");
openButton.addEventListener("click", () => fileInput.click());
const undoButton = el("button", { type: "button", class: "btn small", "aria-keyshortcuts": "Control+Z", text: "Undo" });
undoButton.addEventListener("click", undo);
const redoButton = el("button", { type: "button", class: "btn small", "aria-keyshortcuts": "Control+Shift+Z", text: "Redo" });
redoButton.addEventListener("click", redo);

const topbar = el(
  "header",
  { class: "panel topbar" },
  el("div", { class: "brand" }, el("span", { class: "brand-name", text: "RONIN AUDIO" }), el("span", { class: "brand-sub", text: `SFX generator ${VERSION}` })),
  el("label", { class: "field" }, el("span", { class: "engraved", text: "Name" }), nameInput),
  el("label", { class: "field" }, el("span", { class: "engraved", text: "Category" }), categorySelect),
  el("label", { class: "field" }, el("span", { class: "engraved", text: "Seed" }), seedInput),
  el("div", { class: "spacer" }),
  rateSeg.root,
  el("div", { class: "toolbar" }, playButton, loopToggle.root, exportButton),
);

// Preset browser.
const categoryBar = el("div", { class: "categories", role: "tablist", "aria-label": "Preset categories" });
const categoryButtons = GENERATOR_CATEGORIES.map((c) => {
  const b = el("button", { type: "button", role: "tab", "data-category": c, "aria-controls": "preset-list", text: CATEGORY_NAMES[c] ?? c });
  b.addEventListener("click", () => {
    state.category = c;
    refreshBrowser();
    saveSession();
  });
  b.addEventListener("keydown", (e) => {
    const i = GENERATOR_CATEGORIES.indexOf(c);
    let next = -1;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") next = (i + 1) % GENERATOR_CATEGORIES.length;
    if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = (i - 1 + GENERATOR_CATEGORIES.length) % GENERATOR_CATEGORIES.length;
    if (next < 0) return;
    e.preventDefault();
    e.stopPropagation();
    state.category = GENERATOR_CATEGORIES[next]!;
    refreshBrowser();
    categoryButtons[next]!.focus();
  });
  categoryBar.append(b);
  return b;
});
const presetList = el("ul", { class: "preset-list", id: "preset-list", role: "listbox", tabindex: "0", "aria-label": "Presets in this category" });
presetList.addEventListener("keydown", (e) => {
  const items = inCategory(state.category);
  if (items.length === 0) return;
  const i = items.findIndex((b) => b.id === state.selectedId);
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    const next = e.key === "ArrowDown" ? Math.min(items.length - 1, i + 1) : Math.max(0, i - 1);
    loadBundled(items[next]!.id, false);
  } else if (e.key === "Enter") {
    if (i < 0) loadBundled(items[0]!.id, true);
    else void play();
  } else return;
  e.preventDefault();
  e.stopPropagation();
});

const genSeedInput = el("input", { class: "text-input", type: "text", inputmode: "numeric", "aria-label": "Generator seed" });
genSeedInput.addEventListener("change", () => {
  const n = Number(genSeedInput.value);
  if (/^\d{1,10}$/.test(genSeedInput.value.trim()) && n <= 4294967295) {
    state.genSeed = n;
    genSeedInput.setAttribute("aria-invalid", "false");
  } else genSeedInput.setAttribute("aria-invalid", "true");
});
genSeedInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    genSeedInput.dispatchEvent(new Event("change"));
    if (genSeedInput.getAttribute("aria-invalid") !== "true") generate();
  }
  e.stopPropagation();
});
const seedStep = (d: number): void => {
  state.genSeed = Math.min(4294967295, Math.max(0, state.genSeed + d));
  genSeedInput.value = String(state.genSeed);
  generate();
};
const prevSeed = el("button", { type: "button", class: "btn small", "aria-label": "Previous seed", text: "◀" });
prevSeed.addEventListener("click", () => seedStep(-1));
const nextSeed = el("button", { type: "button", class: "btn small", "aria-label": "Next seed", text: "▶" });
nextSeed.addEventListener("click", () => seedStep(1));
const generateButton = el("button", { type: "button", class: "btn", "aria-keyshortcuts": "R", "data-action": "generate" });
generateButton.addEventListener("click", () => {
  genSeedInput.dispatchEvent(new Event("change"));
  generate();
});
const amountField: NumberField = { kind: "number", min: 0.05, max: 1, default: 0.15, label: "Mutation amount", unit: "", step: 0.05 };
const amountKnob = knob({ field: amountField, label: "Mutation amount", short: "Amount", onInput: (val) => (state.mutateAmount = val) });
amountKnob.set(state.mutateAmount);
const mutateButton = el("button", { type: "button", class: "btn", "aria-keyshortcuts": "M", "data-action": "mutate" }, "Mutate", el("span", { class: "key", "aria-hidden": "true", text: "M" }));
mutateButton.addEventListener("click", mutate);
const genNote = el("div", { class: "note", "aria-live": "polite" });

const browser = el(
  "nav",
  { class: "panel browser", "aria-label": "Preset browser" },
  el("h2", { class: "module-title" }, "Presets", el("span", { class: "aside toolbar" }, openButton, saveButton, fileInput)),
  categoryBar,
  presetList,
  el(
    "div",
    { class: "generator" },
    el("span", { class: "engraved", text: "Randomise" }),
    el("div", { class: "row" }, prevSeed, genSeedInput, nextSeed),
    generateButton,
    el("div", { class: "row end" }, amountKnob.root, mutateButton),
    el("div", { class: "row" }, undoButton, redoButton),
    genNote,
  ),
);

// Centre: screens and readouts.
const scopeAside = el("span", { class: "aside" });
const specMode = segmented("Display", ["spectrum", "spectrogram"], { spectrum: "Spectrum", spectrogram: "Spectrogram" }, (mode) => {
  spectrumView.setMode(mode as "spectrum" | "spectrogram");
});
specMode.set("spectrum");
const readouts = el("div", { class: "panel readouts", role: "group", "aria-label": "Measurements" });
for (const [key, label] of [
  ["length", "Length"],
  ["samples", "Samples"],
  ["peak", "Peak"],
  ["loudness", "Loudness"],
  ["gain", "Norm gain"],
  ["dc", "DC offset"],
  ["render", "Render"],
] as const) {
  const value = el("span", { class: "readout-value", text: "–" });
  readoutValues.set(key, value);
  readouts.append(el("div", { class: "readout-cell" }, el("span", { class: "readout-label", text: label }), value));
}
const centre = el(
  "main",
  { class: "center" },
  el("section", { class: "panel screen-panel", "aria-label": "Waveform" }, el("h2", { class: "module-title" }, "Waveform", scopeAside), scopeHost),
  el("section", { class: "panel screen-panel", "aria-label": "Spectrum" }, el("h2", { class: "module-title" }, "Analyser", el("span", { class: "aside" }, specMode.root)), specHost),
  readouts,
);

// Right: parameter pages.
const tabs = el("div", { class: "voice-tabs", role: "tablist", "aria-label": "Parameter pages" });
const pageHost = el("div", { class: "params-scroll" });
const pages: Record<string, HTMLElement> = {};
const voicePageEl = voicePage();
pages.voice = voicePageEl;
pages.fx = fxPage();
pages.master = masterPage();
const removeVoice = el("button", { type: "button", class: "btn small", text: "Remove voice" });
removeVoice.addEventListener("click", () => {
  if (state.preset.voices.length <= 1) return;
  const next = clonePreset(state.preset);
  next.voices.splice(voiceIndex(), 1);
  state.page = "v0";
  applyPreset(next);
});
const params = el("aside", { class: "panel params", "aria-label": "Parameters" }, tabs, pageHost);

function refreshTabs(): void {
  tabs.replaceChildren();
  const add = (id: string, label: string): void => {
    const t = el("button", { type: "button", role: "tab", "aria-selected": String(state.page === id), "data-page": id, text: label });
    t.tabIndex = state.page === id ? 0 : -1;
    t.addEventListener("click", () => showPage(id));
    t.addEventListener("keydown", (e) => {
      const all = [...tabs.querySelectorAll<HTMLElement>('[role="tab"]')];
      const i = all.indexOf(t);
      let n = -1;
      if (e.key === "ArrowRight") n = (i + 1) % all.length;
      if (e.key === "ArrowLeft") n = (i - 1 + all.length) % all.length;
      if (n < 0) return;
      e.preventDefault();
      e.stopPropagation();
      all[n]!.click();
      tabs.querySelector<HTMLElement>(`[data-page="${all[n]!.dataset.page}"]`)?.focus();
    });
    tabs.append(t);
  };
  state.preset.voices.forEach((_, i) => add(`v${i}`, `Voice ${i + 1}`));
  if (state.preset.voices.length < MAX_VOICES) {
    const plus = el("button", { type: "button", class: "btn small", "aria-label": "Add a voice", text: "+" });
    plus.addEventListener("click", () => {
      const next = clonePreset(state.preset);
      next.voices.push(clonePreset(defaultPreset()).voices[0]!);
      const parsed = parsePreset(next);
      if (!parsed.ok) return;
      state.page = `v${next.voices.length - 1}`;
      applyPreset(parsed.preset);
    });
    tabs.append(plus);
  }
  tabs.append(el("span", { class: "spacer" }));
  add("fx", "Effects");
  add("master", "Master");
}

function showPage(id: string): void {
  state.page = id;
  refreshAll();
}

function refreshPage(): void {
  const key = state.page.startsWith("v") ? "voice" : state.page;
  const page = pages[key]!;
  if (pageHost.firstChild !== page) pageHost.replaceChildren(page);
  if (key === "voice") {
    removeVoice.disabled = state.preset.voices.length <= 1;
    const title = page.querySelector(".vmodule .module-title");
    if (title && !title.contains(removeVoice)) title.append(el("span", { class: "aside" }, removeVoice));
  }
}

function refreshBrowser(): void {
  categoryButtons.forEach((b, i) => {
    const on = GENERATOR_CATEGORIES[i] === state.category;
    b.setAttribute("aria-selected", String(on));
    b.tabIndex = on ? 0 : -1;
  });
  presetList.replaceChildren(
    ...inCategory(state.category).map((b) => {
      const li = el("li", { role: "option", id: `preset-${b.id.replace(/\//g, "-")}`, "aria-selected": String(b.id === state.selectedId), "data-id": b.id });
      li.append(el("span", { text: b.preset.name }), el("span", { class: "meta", text: b.preset.master.loop ? "loop" : `${presetLengthLabel(b.preset)}` }));
      li.addEventListener("click", () => loadBundled(b.id, true));
      return li;
    }),
  );
  const sel = state.selectedId ? `preset-${state.selectedId.replace(/\//g, "-")}` : "";
  if (sel) presetList.setAttribute("aria-activedescendant", sel);
  else presetList.removeAttribute("aria-activedescendant");
  generateButton.replaceChildren(`Generate ${CATEGORY_NAMES[state.category] ?? state.category}`, el("span", { class: "key", "aria-hidden": "true", text: "R" }));
  genSeedInput.value = String(state.genSeed);
}

function presetLengthLabel(p: Preset): string {
  let longest = 0;
  for (const vo of p.voices) longest = Math.max(longest, vo.start + vo.env.attack + vo.env.decay + vo.env.sustainTime + vo.env.release);
  return longest < 1 ? `${Math.round(longest * 1000)} ms` : `${longest.toFixed(1)} s`;
}

function refreshAll(): void {
  refreshTabs();
  refreshPage();
  for (const b of bound) b.refresh();
  rateSeg.set(String(state.sampleRate));
  undoButton.disabled = undoStack.length === 0;
  redoButton.disabled = redoStack.length === 0;
}

app.append(topbar, browser, centre, params, alertBox, live);

// ---------------------------------------------------------------- keyboard and drop

document.addEventListener("keydown", (e) => {
  const t = e.target as HTMLElement | null;
  const typing = t && (t.tagName === "INPUT" || t.tagName === "SELECT" || t.tagName === "TEXTAREA");
  if (typing) return;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === "z") {
    e.preventDefault();
    if (e.shiftKey) redo();
    else undo();
    return;
  }
  if (mod && e.key.toLowerCase() === "y") {
    e.preventDefault();
    redo();
    return;
  }
  if (mod || e.altKey) return;
  const role = t?.getAttribute("role");
  const pressable = t && (t.tagName === "BUTTON" || role === "radio" || role === "switch" || role === "tab");
  if (e.key === " " && !pressable) {
    e.preventDefault();
    togglePlay();
  } else if (e.key === "r" || e.key === "R") {
    state.genSeed = Math.min(4294967295, state.genSeed + 1);
    genSeedInput.value = String(state.genSeed);
    generate();
  } else if (e.key === "m" || e.key === "M") {
    mutate();
  } else if (e.key === "e" || e.key === "E") {
    void exportWav();
  } else if (e.key === "Escape") {
    hideAlert();
    player.stop();
  }
});

window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("drop", (e) => {
  e.preventDefault();
  const f = e.dataTransfer?.files?.[0];
  if (f) void openFile(f);
});

let resizeTimer = 0;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(() => {
    scope.draw();
    spectrumView.draw();
  }, 60);
});

// ---------------------------------------------------------------- start

const wanted = query.get("preset");
if (wanted && BUNDLED.some((b) => b.id === wanted)) {
  const b = BUNDLED.find((x) => x.id === wanted)!;
  state.preset = clonePreset(b.preset);
  state.selectedId = b.id;
  state.category = (GENERATOR_CATEGORIES as readonly string[]).includes(b.preset.category) ? (b.preset.category as GenCategory) : "laser";
} else if (!restoreSession()) {
  const first = BUNDLED.find((b) => b.id === "laser/coil-snap") ?? BUNDLED[0];
  if (first) {
    state.preset = clonePreset(first.preset);
    state.selectedId = first.id;
  }
}
const rateParam = query.get("rate");
if (rateParam === "44100" || rateParam === "48000") state.sampleRate = Number(rateParam) as 44100 | 48000;
const viewParam = query.get("view");
if (viewParam === "spectrogram") {
  specMode.set("spectrogram");
  spectrumView.setMode("spectrogram");
}
const pageParam = query.get("page");
if (pageParam && /^(v[0-2]|fx|master)$/.test(pageParam)) state.page = pageParam;
if (voiceIndex() >= state.preset.voices.length) state.page = "v0";

refreshAll();
refreshBrowser();
requestRender();
