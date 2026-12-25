/**
 * Front-panel controls: knobs and faders (ARIA sliders), segmented switches (radio groups) and toggle
 * switches. Every control works with the keyboard:
 *   knob / fader: arrows step, Shift+arrows fine, Page Up/Down coarse, Home/End ends,
 *                 Enter types a value, Delete resets to the default; drag vertically with the pointer,
 *                 double-click resets.
 *   segmented:    arrows move the choice.
 */
import type { IntField, NumberField } from "../../src/core/index.ts";

const SVG = "http://www.w3.org/2000/svg";

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<Record<string, string>> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else node.setAttribute(key, value);
  }
  for (const child of children) node.append(child);
  return node;
}

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

type Numeric = NumberField | IntField;

/** Readable number with its unit, sized for a small readout. */
export function formatValue(value: number, field: Numeric): string {
  const unit = field.unit;
  if (field.kind === "int") return `${value}${unit ? " " + unit : ""}`;
  if (unit === "s") {
    if (value === 0) return "0 s";
    if (value < 1) return `${trim(value * 1000, value < 0.01 ? 2 : 1)} ms`;
    return `${trim(value, 2)} s`;
  }
  if (unit === "Hz") {
    if (value >= 1000) return `${trim(value / 1000, value >= 10000 ? 1 : 2)} kHz`;
    return `${trim(value, value < 100 ? 1 : 0)} Hz`;
  }
  const digits = field.step < 0.01 ? 3 : field.step < 0.1 ? 2 : field.step < 1 ? 1 : 0;
  const text = trim(value, digits);
  const signed = field.min < 0 && value > 0 ? "+" + text : text;
  return unit ? `${signed} ${unit}` : signed;
}

function trim(v: number, digits: number): string {
  const s = v.toFixed(digits);
  return digits > 0 ? s.replace(/\.?0+$/, "") || "0" : s;
}

/** Map between a value and a 0..1 control position (log fields use a logarithmic travel). */
export function toPosition(value: number, field: Numeric): number {
  if (field.kind === "number" && field.scale === "log") {
    const lo = field.min > 0 ? field.min : field.max / 10000;
    if (value <= field.min) return 0;
    if (value <= lo) return 0;
    return Math.min(1, Math.log(value / lo) / Math.log(field.max / lo));
  }
  return (value - field.min) / (field.max - field.min);
}

export function fromPosition(pos: number, field: Numeric): number {
  const p = Math.min(1, Math.max(0, pos));
  let v: number;
  if (field.kind === "number" && field.scale === "log") {
    const lo = field.min > 0 ? field.min : field.max / 10000;
    v = p <= 0 ? field.min : lo * Math.pow(field.max / lo, p);
  } else {
    v = field.min + p * (field.max - field.min);
  }
  return quantize(v, field);
}

function quantize(v: number, field: Numeric): number {
  const clamped = Math.min(field.max, Math.max(field.min, v));
  if (field.kind === "int") return Math.round(clamped);
  // Keep 4 significant decimals (presets are snapped to 1/10000 anyway).
  return Math.round(clamped * 10000) / 10000;
}

export interface SliderOptions {
  field: Numeric;
  label: string;
  /** Short engraved label; the full label is the accessible name. */
  short?: string;
  size?: "small" | "normal" | "large";
  /** Custom readout text (default: formatValue). */
  format?: (value: number) => string;
  onInput: (value: number) => void;
}

export interface SliderControl {
  root: HTMLElement;
  set(value: number): void;
  setDisabled(disabled: boolean): void;
}

function sliderBehaviour(
  handle: HTMLElement,
  readout: HTMLOutputElement,
  opts: SliderOptions,
  draw: (pos: number, value: number) => void,
): SliderControl & { value: () => number } {
  const field = opts.field;
  let value = field.default;
  let disabled = false;
  handle.setAttribute("role", "slider");
  handle.tabIndex = 0;
  handle.setAttribute("aria-label", opts.label);
  handle.setAttribute("aria-valuemin", String(field.min));
  handle.setAttribute("aria-valuemax", String(field.max));

  const show = (v: number): void => {
    value = v;
    const text = opts.format ? opts.format(v) : formatValue(v, field);
    readout.textContent = text;
    handle.setAttribute("aria-valuenow", String(v));
    handle.setAttribute("aria-valuetext", text);
    draw(toPosition(v, field), v);
  };
  const commit = (v: number): void => {
    const q = quantize(v, field);
    if (q === value) return;
    show(q);
    opts.onInput(q);
  };
  const stepBy = (dir: number, size: "fine" | "normal" | "coarse"): void => {
    if (field.kind === "number" && field.scale === "log") {
      const amount = size === "fine" ? 0.001 : size === "coarse" ? 0.05 : 0.005;
      let pos = toPosition(value, field) + dir * amount;
      if (value <= field.min && dir > 0 && field.min === 0) pos = amount;
      commit(fromPosition(pos, field));
    } else {
      const step = field.kind === "int" ? 1 : field.step;
      const mult = size === "fine" ? 0.1 : size === "coarse" ? 10 : 1;
      commit(value + dir * step * mult);
    }
  };

  handle.addEventListener("keydown", (e) => {
    if (disabled) return;
    const size = e.shiftKey ? "fine" : "normal";
    switch (e.key) {
      case "ArrowUp":
      case "ArrowRight":
        stepBy(1, size);
        break;
      case "ArrowDown":
      case "ArrowLeft":
        stepBy(-1, size);
        break;
      case "PageUp":
        stepBy(1, "coarse");
        break;
      case "PageDown":
        stepBy(-1, "coarse");
        break;
      case "Home":
        commit(field.min);
        break;
      case "End":
        commit(field.max);
        break;
      case "Delete":
      case "Backspace":
        commit(field.default);
        break;
      case "Enter":
        startEdit();
        break;
      default:
        return;
    }
    e.preventDefault();
    e.stopPropagation();
  });

  let dragFrom: { y: number; pos: number } | null = null;
  handle.addEventListener("pointerdown", (e) => {
    if (disabled || e.button !== 0) return;
    handle.focus();
    handle.setPointerCapture(e.pointerId);
    dragFrom = { y: e.clientY, pos: toPosition(value, field) };
    e.preventDefault();
  });
  handle.addEventListener("pointermove", (e) => {
    if (!dragFrom) return;
    const travel = e.shiftKey ? 1600 : 220;
    commit(fromPosition(dragFrom.pos + (dragFrom.y - e.clientY) / travel, field));
  });
  const end = (): void => {
    dragFrom = null;
  };
  handle.addEventListener("pointerup", end);
  handle.addEventListener("pointercancel", end);
  handle.addEventListener("dblclick", () => {
    if (!disabled) commit(field.default);
  });

  const startEdit = (): void => {
    if (disabled) return;
    const input = el("input", { class: "readout-edit", type: "text", inputmode: "decimal", "aria-label": `${opts.label} value` });
    input.value = String(value);
    readout.replaceWith(input);
    input.focus();
    input.select();
    let done = false;
    const finish = (accept: boolean): void => {
      if (done) return;
      done = true;
      if (accept) {
        const parsed = parseTyped(input.value, field);
        if (parsed !== null) commit(parsed);
      }
      input.replaceWith(readout);
      handle.focus();
    };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") finish(true);
      else if (e.key === "Escape") finish(false);
      e.stopPropagation();
    });
    input.addEventListener("blur", () => finish(true));
  };
  readout.addEventListener("click", startEdit);

  show(value);
  return {
    root: handle,
    value: () => value,
    set: (v: number) => show(v),
    setDisabled: (d: boolean) => {
      disabled = d;
      handle.setAttribute("aria-disabled", String(d));
      handle.closest(".ctl")?.setAttribute("data-off", String(d));
    },
  };
}

/** "250 ms", "1.5k", "440" -> number in the field's unit, or null. */
export function parseTyped(text: string, field: Numeric): number | null {
  const m = /^\s*([+-]?\d*\.?\d+(?:e[+-]?\d+)?)\s*(k|ms)?/i.exec(text.replace(",", "."));
  if (!m) return null;
  let v = Number(m[1]);
  const suffix = m[2]?.toLowerCase();
  if (suffix === "k") v *= 1000;
  if (suffix === "ms" && field.unit === "s") v /= 1000;
  if (!Number.isFinite(v)) return null;
  return v;
}

const ARC_START = -135;
const ARC_END = 135;

function polar(cx: number, cy: number, r: number, deg: number): [number, number] {
  const a = ((deg - 90) * Math.PI) / 180;
  return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
}

function arcPath(r: number, from: number, to: number): string {
  if (Math.abs(to - from) < 0.5) return "";
  const [x1, y1] = polar(32, 32, r, from);
  const [x2, y2] = polar(32, 32, r, to);
  const large = Math.abs(to - from) > 180 ? 1 : 0;
  const sweep = to > from ? 1 : 0;
  return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${large} ${sweep} ${x2.toFixed(2)} ${y2.toFixed(2)}`;
}

/** A rotary knob with an engraved scale, a value arc and a numeric readout. */
export function knob(opts: SliderOptions): SliderControl {
  const face = el("div", { class: "knob-face" });
  const s = svg("svg", { viewBox: "0 0 64 64", "aria-hidden": "true" });
  for (let i = 0; i <= 10; i++) {
    const deg = ARC_START + ((ARC_END - ARC_START) * i) / 10;
    const [x1, y1] = polar(32, 32, 29, deg);
    const [x2, y2] = polar(32, 32, i % 5 === 0 ? 33.5 : 32, deg);
    s.append(svg("line", { x1, y1, x2, y2, class: i % 5 === 0 ? "knob-tick major" : "knob-tick" }));
  }
  const arc = svg("path", { class: "knob-arc", d: "" });
  s.append(arc);
  s.append(svg("circle", { cx: 32, cy: 32, r: 24, class: "knob-rim" }));
  s.append(svg("circle", { cx: 32, cy: 32, r: 21.5, class: "knob-body" }));
  s.append(svg("circle", { cx: 32, cy: 32, r: 15, class: "knob-cap" }));
  const pointer = svg("line", { x1: 32, y1: 32, x2: 32, y2: 13.5, class: "knob-pointer" });
  s.append(pointer);
  face.append(s);
  const readout = el("output", { class: "readout" });
  const field = opts.field;
  const bipolar = field.min < 0 && field.max > 0;
  const zeroPos = bipolar ? toPosition(0, field) : 0;
  const control = sliderBehaviour(face, readout, opts, (pos) => {
    const deg = ARC_START + (ARC_END - ARC_START) * pos;
    pointer.setAttribute("transform", `rotate(${deg.toFixed(2)} 32 32)`);
    const zeroDeg = ARC_START + (ARC_END - ARC_START) * zeroPos;
    arc.setAttribute("d", arcPath(27, Math.min(zeroDeg, deg), Math.max(zeroDeg, deg)));
  });
  const root = el(
    "div",
    { class: `ctl knob${opts.size && opts.size !== "normal" ? " " + opts.size : ""}` },
    face,
    el("span", { class: "ctl-label", "aria-hidden": "true", text: opts.short ?? opts.label }),
    readout,
  );
  return { ...control, root };
}

/** A vertical fader with an engraved scale and a numeric readout. */
export function fader(opts: SliderOptions): SliderControl {
  const track = el("div", { class: "fader-track", "aria-orientation": "vertical" });
  const cap = el("div", { class: "fader-cap" });
  track.append(el("div", { class: "fader-slot" }), el("div", { class: "fader-ticks" }), cap);
  const readout = el("output", { class: "readout" });
  const control = sliderBehaviour(track, readout, opts, (pos) => {
    track.style.setProperty("--pos", pos.toFixed(4));
  });
  const root = el("div", { class: "ctl fader" }, track, el("span", { class: "ctl-label", "aria-hidden": "true", text: opts.short ?? opts.label }), readout);
  return { ...control, root };
}

export interface ChoiceControl {
  root: HTMLElement;
  set(value: string): void;
  setDisabled(disabled: boolean): void;
}

/** Segmented switch: a radio group with roving focus. */
export function segmented(label: string, values: readonly string[], names: Record<string, string>, onChange: (v: string) => void): ChoiceControl {
  const root = el("div", { class: "seg", role: "radiogroup", "aria-label": label });
  let current = "";
  let disabled = false;
  const buttons = values.map((v) => {
    const b = el("button", { type: "button", role: "radio", "data-value": v, text: names[v] ?? v });
    b.addEventListener("click", () => {
      if (disabled) return;
      choose(v, true);
    });
    b.addEventListener("keydown", (e) => {
      const i = values.indexOf(current);
      let next = -1;
      if (e.key === "ArrowRight" || e.key === "ArrowDown") next = (i + 1) % values.length;
      else if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = (i - 1 + values.length) % values.length;
      else if (e.key === "Home") next = 0;
      else if (e.key === "End") next = values.length - 1;
      if (next < 0 || disabled) return;
      e.preventDefault();
      e.stopPropagation();
      choose(values[next]!, true);
      buttons[next]!.focus();
    });
    root.append(b);
    return b;
  });
  const choose = (v: string, notify: boolean): void => {
    current = v;
    buttons.forEach((b, i) => {
      const on = values[i] === v;
      b.setAttribute("aria-checked", String(on));
      b.tabIndex = on ? 0 : -1;
    });
    if (notify) onChange(v);
  };
  return {
    root,
    set: (v) => {
      if (v !== current) choose(v, false);
    },
    setDisabled: (d) => {
      disabled = d;
      root.setAttribute("aria-disabled", String(d));
    },
  };
}

export interface ToggleControl {
  root: HTMLButtonElement;
  set(on: boolean): void;
}

export function toggle(label: string, onChange: (on: boolean) => void): ToggleControl {
  const root = el("button", { type: "button", class: "switch", role: "switch", "aria-checked": "false" }, el("span", { class: "switch-slot", "aria-hidden": "true" }), label);
  let on = false;
  root.addEventListener("click", () => {
    on = !on;
    root.setAttribute("aria-checked", String(on));
    onChange(on);
  });
  return {
    root,
    set: (v) => {
      on = v;
      root.setAttribute("aria-checked", String(v));
    },
  };
}
