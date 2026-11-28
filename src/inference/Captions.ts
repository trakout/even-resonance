import { audible, RATE, Ring, STEP } from "../audio/Audio.ts";
import type { Kind } from "./Assets.ts";

// End a phrase after 400 ms of quiet. Continuous speech gets a fresh caption
// every 3.5 s, with some shared audio so a word on the boundary stays audible.
export class CaptionSegments {
  private ring = new Ring(5 * RATE);
  private cursor = 0;
  private start: number | null = null;
  private lastSpeech = 0;

  push(samples: Float32Array, emit: (segment: Float32Array) => void) {
    this.ring.append(samples);
    while (this.cursor + STEP <= this.ring.end) {
      const end = this.cursor + STEP;
      if (audible(this.ring.slice(this.cursor, end))) {
        this.start ??= Math.max(0, this.cursor - 2 * STEP);
        this.lastSpeech = end;
      }
      this.cursor = end;
      if (this.start === null) continue;
      if (end - this.lastSpeech >= 4 * STEP) {
        this.flush(emit);
      } else if (end - this.start >= 3.5 * RATE) {
        emit(this.ring.slice(this.start, end));
        this.start = null;
      }
    }
  }

  flush(emit: (segment: Float32Array) => void) {
    if (this.start !== null && this.lastSpeech - this.start >= 3 * STEP) {
      emit(
        this.ring.slice(
          this.start,
          Math.min(this.ring.end, this.lastSpeech + STEP),
        ),
      );
    }
    this.start = null;
  }
}

export class Captions {
  private worker = new Worker(new URL("./caption-worker.ts", import.meta.url), {
    type: "module",
  });
  private segments = new CaptionSegments();
  private ready = false;
  private busy = false;
  private closed = false;
  private pending: Float32Array | null = null;
  private drained?: () => void;

  constructor(
    files: Partial<Record<Kind, File>>,
    show: (text: string) => void,
    status: (text: string) => void,
  ) {
    const fail = (why: string) => {
      if (this.closed) return;
      this.close();
      status("Captions unavailable · " + why);
    };
    this.worker.onerror = (e) => fail(e.message || "Caption worker stopped");
    this.worker.onmessage = ({ data }) => {
      if (this.closed) return;
      if (data.type === "error") return fail(data.text);
      if (data.type === "ready") {
        this.ready = true;
        status("");
      } else if (data.type === "caption") {
        this.busy = false;
        if (data.text) show(data.text);
      }
      this.pump();
    };
    this.worker.postMessage({ type: "load", files });
    this.onBacklog = () => status("Captions catching up · skipped a phrase");
  }
  private onBacklog: () => void;
  private enqueue = (samples: Float32Array) => {
    if (this.pending) this.onBacklog();
    this.pending = samples;
    this.pump();
  };
  private pump() {
    if (!this.pending && !this.busy) {
      this.drained?.();
      this.drained = undefined;
    } else if (this.ready && !this.busy && this.pending) {
      const samples = this.pending;
      this.pending = null;
      this.busy = true;
      this.worker.postMessage({ type: "speech", samples }, [samples.buffer]);
    }
  }
  push(samples: Float32Array) {
    if (!this.closed) this.segments.push(samples, this.enqueue);
  }
  async finish() {
    if (this.closed) return;
    this.segments.flush(this.enqueue);
    if (this.pending || this.busy)
      await new Promise<void>((r) => {
        this.drained = r;
      });
  }
  close() {
    this.closed = true;
    this.worker.terminate();
    this.pending = null;
    this.segments = new CaptionSegments();
    this.drained?.();
    this.drained = undefined;
  }
}
