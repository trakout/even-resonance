import { HOP, RATE, STEP, WINDOW } from "../audio/Audio.ts";

const holdTime = 10 * RATE;
const framesPerWindow = WINDOW / STEP;
const minimumVoicedFrames = Math.ceil(framesPerWindow * 0.75);

export const labels = [
  "Anger",
  "Disgust",
  "Fear",
  "Happiness",
  "Neutral",
  "Sadness",
  "Surprise",
];
export const scoreIndices = [0, 1, 2, 3, 4, 6, 7];
export type Signature = {
  speakers: number[];
  scores: number[] | null;
  end: number;
};
export type Request = {
  turn: number;
  speaker: number;
  start: number;
  end: number;
};
export function validateScores(values: readonly number[]) {
  if (
    values.length !== 9 ||
    values.some((v) => !Number.isFinite(v) || v < 0 || v > 1) ||
    Math.abs(values.reduce((a, b) => a + b, 0) - 1) > 0.01
  )
    throw new Error("Invalid emotion model output");
}
export class Turns {
  state: Signature = { speakers: [], scores: null, end: 0 };
  private turn = 0;
  private lastSpeechEnd = 0;
  private voicedFrames: boolean[] = [];
  private lastRequest = -Infinity;
  private lastResult = -1;
  private numbers = new Map<number, number>();
  activity(
    slots: number[],
    start: number,
    eligible = slots.length === 1,
  ): Request | null {
    const speakers = slots.map((slot) => {
      if (!this.numbers.has(slot))
        this.numbers.set(slot, this.numbers.size + 1);
      return this.numbers.get(slot)!;
    });
    const end = start + STEP;
    const continuous = start === this.state.end;
    const holding =
      !speakers.length &&
      continuous &&
      this.state.speakers.length === 1 &&
      end - this.lastSpeechEnd < holdTime;
    const displayed = holding ? this.state.speakers : speakers;
    if (!continuous || displayed.join() !== this.state.speakers.join()) {
      this.turn++;
      this.voicedFrames = [];
      this.lastRequest = -Infinity;
      this.lastResult = -1;
      this.state = { speakers: displayed, end, scores: null };
    }
    this.state.end = end;
    if (speakers.length) this.lastSpeechEnd = end;
    if (displayed.length !== 1) return null;

    // Keep the display through silence, but only classify a mostly voiced window.
    const voiced = eligible && speakers.length === 1;
    this.voicedFrames.push(voiced);
    if (this.voicedFrames.length > framesPerWindow) this.voicedFrames.shift();
    if (
      !voiced ||
      end - this.lastRequest < HOP ||
      this.voicedFrames.length < framesPerWindow ||
      this.voicedFrames.filter(Boolean).length < minimumVoicedFrames
    )
      return null;
    this.lastRequest = end;
    return { speaker: speakers[0], turn: this.turn, start: end - WINDOW, end };
  }
  accept(req: Request, scores: number[]) {
    validateScores(scores);
    if (
      this.turn !== req.turn ||
      req.speaker !== this.state.speakers[0] ||
      req.end <= this.lastResult
    )
      return false;
    this.lastResult = req.end;
    const previous = this.state.scores;
    this.state.scores = scores.map((v, i) =>
      previous ? 0.4 * v + 0.6 * previous[i] : v,
    );
    return true;
  }
}
