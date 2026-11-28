import {
  Ring,
  audible,
  decodePCM,
  RATE,
  STEP,
  WINDOW,
} from "../audio/Audio.ts";
import { pitchMovement } from "../audio/Pitch.ts";
import { Device } from "./Device.ts";
import { Captions } from "./Captions.ts";
import type { Kind } from "./Assets.ts";
import { Remote, type Mode } from "./Remote.ts";
import { Turns, type Request, type Signature } from "./Signature.ts";
export type Setup = {
  mode: Mode;
  origin: string;
  key: string;
  pitch: boolean;
  speakerFile?: File;
  emotionFile?: File;
};
export type Frame = Signature & {
  pitch: number | null;
  speakerMs: number | null;
  emotionMs: number | null;
  skipped: number;
};
export const blank = (): Frame => ({
  speakers: [],
  scores: null,
  end: 0,
  pitch: null,
  speakerMs: null,
  emotionMs: null,
  skipped: 0,
});
class Timings {
  private values: number[] = [];
  record(ms: number) {
    if (Number.isFinite(ms)) {
      this.values.push(ms);
      if (this.values.length > 300) this.values.shift();
    }
  }
  p95() {
    return this.values.length
      ? [...this.values].sort((a, b) => a - b)[
          Math.ceil(this.values.length * 0.95) - 1
        ]
      : null;
  }
}
export class Session {
  private captions?: Captions;
  private speaker?: Device;
  private emotion?: Device;
  private remote?: Remote;
  private ring = new Ring(5 * RATE);
  private turns = new Turns();
  private speakerTimes = new Timings();
  private emotionTimes = new Timings();
  private skipped = 0;
  private movement: number | null = null;
  private inflight: Request | null = null;
  private active = true;
  private pendingByte: number | null = null;
  private setup: Setup;
  private show: (s: Frame) => void;
  private status: (s: string) => void;
  private fail: (s: string) => void;
  constructor(
    setup: Setup,
    show: (s: Frame) => void,
    status: (s: string) => void,
    fail: (s: string) => void,
  ) {
    this.setup = setup;
    this.show = show;
    this.status = status;
    this.fail = fail;
  }
  async load() {
    const { mode, origin, key, speakerFile, emotionFile } = this.setup;
    const fail = (s: string) => {
      if (this.active) this.fail(s);
    };
    const status = (s: string) => {
      if (this.active) this.status(s);
    };
    if (mode !== "phone") {
      this.remote = new Remote(
        origin,
        key,
        mode,
        (r) => {
          if (!this.active) return;
          if (r.type === "activity")
            this.activity(r.start, r.slots, r.ms, r.eligible);
          if (r.type === "scores") this.scored(r.scores, r.ms);
        },
        fail,
      );
      await this.remote.ready;
    }
    if (mode !== "server" && this.active) {
      this.speaker = new Device(
        "speaker",
        status,
        (r) => {
          if (this.active && r.type === "activity")
            this.activity(r.start, r.slots, r.ms, r.eligible);
        },
        fail,
        speakerFile,
      );
      await this.speaker.ready;
    }
    if (mode === "phone" && this.active) {
      const degraded = (why: string) => {
        if (!this.active) return;
        this.emotion?.close();
        this.emotion = undefined;
        this.inflight = null;
        this.turns.state.scores = null;
        status("Speaker tracking only · " + why);
      };
      this.emotion = new Device(
        "emotion",
        status,
        (r) => {
          if (this.active && r.type === "scores") this.scored(r.scores, r.ms);
        },
        degraded,
        emotionFile,
      );
      try {
        await this.emotion.ready;
      } catch (e) {
        if (this.emotion) degraded((e as Error).message);
      }
    }
  }
  setCaptions(
    files: Partial<Record<Kind, File>> | null,
    show: (text: string) => void,
    status: (text: string) => void,
  ) {
    this.captions?.close();
    this.captions = undefined;
    if (files && this.active) {
      try {
        this.captions = new Captions(files, show, status);
      } catch (e) {
        status("Captions unavailable · " + (e as Error).message);
      }
    }
  }
  finishCaptions() {
    return this.captions?.finish();
  }
  push(raw: Uint8Array) {
    if (!this.active || !raw.length) return;
    try {
      if (raw.length > 2 * RATE)
        throw Error("Unexpected microphone packet size");
      if (this.pendingByte !== null) {
        const joined = new Uint8Array(raw.length + 1);
        joined[0] = this.pendingByte;
        joined.set(raw, 1);
        raw = joined;
      }
      this.pendingByte = raw.length % 2 ? raw[raw.length - 1] : null;
      const bytes = raw.subarray(0, raw.length - (raw.length % 2));
      if (!bytes.length) return;
      const samples = decodePCM(bytes);
      this.ring.append(samples);
      this.captions?.push(samples);
      this.remote?.push(bytes);
      this.speaker?.push(samples);
    } catch (e) {
      this.fail((e as Error).message);
    }
  }
  private activity(
    start: number,
    slots: number[],
    ms: number,
    eligible: boolean,
  ) {
    if (
      !Number.isSafeInteger(start) ||
      start < 0 ||
      start % STEP ||
      start + STEP > this.ring.end ||
      !Array.isArray(slots) ||
      slots.some((s) => !Number.isInteger(s) || s < 1 || s > 4)
    ) {
      this.fail("Invalid speaker timeline");
      return;
    }
    try {
      this.speakerTimes.record(ms);
      // Apply silence gating to the exact delayed frame, in the original clock.
      const voiced = audible(this.ring.slice(start, start + STEP));
      const req = this.turns.activity(
        voiced ? slots : [],
        start,
        voiced && eligible,
      );
      if (!this.turns.state.scores) this.movement = null;
      if (req) {
        if (this.inflight) this.skipped++;
        else {
          const window = this.ring.slice(req.start, req.end);
          if (this.setup.pitch) this.movement = pitchMovement(window);
          if (this.emotion || this.remote) {
            this.inflight = req;
            if (this.remote) this.remote.score(req);
            else this.emotion!.score(window);
          }
        }
      }
      this.draw();
    } catch (e) {
      this.fail((e as Error).message);
    }
  }
  private scored(scores: number[], ms: number) {
    if (!this.inflight) return;
    try {
      this.emotionTimes.record(ms);
      this.turns.accept(this.inflight, scores);
      this.inflight = null;
      this.draw();
    } catch (e) {
      this.fail((e as Error).message);
    }
  }
  private draw() {
    this.show({
      ...this.turns.state,
      pitch: this.movement,
      speakerMs: this.speakerTimes.p95(),
      emotionMs: this.emotionTimes.p95(),
      skipped: this.skipped,
    });
  }
  close() {
    this.active = false;
    this.captions?.close();
    this.speaker?.close();
    this.emotion?.close();
    this.remote?.close();
    this.pendingByte = null;
    this.ring = new Ring(WINDOW);
    this.turns = new Turns();
    this.inflight = null;
  }
}
