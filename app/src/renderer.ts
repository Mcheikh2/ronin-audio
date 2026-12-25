/**
 * Latest-wins rendering: while the worker is busy only the newest request waits, so dragging a knob
 * never queues up stale renders.
 */
import type { Preset } from "../../src/core/index.ts";
import type { RenderReply, RenderRequest } from "./render.worker.ts";

export type RenderResult = Extract<RenderReply, { ok: true }> & { sampleRate: number; preset: Preset };

export class Renderer {
  private worker: Worker;
  private nextId = 1;
  private busy: RenderRequest | null = null;
  private waiting: RenderRequest | null = null;
  private idleResolvers: (() => void)[] = [];
  private onResult: (r: RenderResult) => void;
  private onError: (message: string) => void;
  latest: RenderResult | null = null;

  constructor(onResult: (r: RenderResult) => void, onError: (message: string) => void) {
    this.onResult = onResult;
    this.onError = onError;
    this.worker = new Worker(new URL("./render.worker.ts", import.meta.url), { type: "module" });
    this.worker.onmessage = (e: MessageEvent<RenderReply>) => this.receive(e.data);
    this.worker.onerror = (e) => {
      this.onError(`render worker failed: ${e.message}`);
      this.busy = null;
    };
  }

  request(preset: Preset, sampleRate: number): void {
    const req: RenderRequest = { id: this.nextId++, preset, sampleRate };
    if (this.busy) this.waiting = req;
    else this.send(req);
  }

  /** Resolves once the newest requested render has arrived. */
  idle(): Promise<void> {
    if (!this.busy && !this.waiting) return Promise.resolve();
    return new Promise((resolve) => this.idleResolvers.push(resolve));
  }

  private send(req: RenderRequest): void {
    this.busy = req;
    this.worker.postMessage(req);
  }

  private receive(reply: RenderReply): void {
    const req = this.busy;
    this.busy = null;
    if (this.waiting) {
      const next = this.waiting;
      this.waiting = null;
      this.send(next);
    }
    if (req && reply.id === req.id) {
      if (reply.ok) {
        this.latest = { ...reply, sampleRate: req.sampleRate, preset: req.preset };
        // Only show a result when no newer request is on its way (no flicker while dragging).
        if (!this.busy) this.onResult(this.latest);
      } else {
        this.onError(reply.error);
      }
    }
    if (!this.busy && !this.waiting) {
      const resolvers = this.idleResolvers;
      this.idleResolvers = [];
      for (const r of resolvers) r();
    }
  }
}
