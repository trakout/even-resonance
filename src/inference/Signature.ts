import { HOP, STEP, WINDOW } from "../audio/Audio.ts";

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
  private start = 0;
  private eligible = false;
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
    if (
      speakers.join() !== this.state.speakers.join() ||
      start !== this.state.end ||
      eligible !== this.eligible
    ) {
      this.eligible = eligible;
      this.turn++;
      this.start = start;
      this.lastRequest = -Infinity;
      this.state = { speakers, end, scores: null };
    } else {
      this.state.end = end;
      if (end - this.lastResult > 3 * HOP) this.state.scores = null;
    }
    if (
      !eligible ||
      speakers.length !== 1 ||
      end - this.start < WINDOW ||
      end - this.lastRequest < HOP
    )
      return null;
    this.lastRequest = end;
    return { speaker: speakers[0], turn: this.turn, start: end - WINDOW, end };
  }
  accept(req: Request, scores: number[]) {
    validateScores(scores);
    if (
      this.turn !== req.turn ||
      req.end <= this.lastResult ||
      this.state.end - req.end > HOP * 2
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
