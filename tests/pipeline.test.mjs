import test from "node:test";
import assert from "node:assert/strict";
import { Ring, decodePCM, WINDOW, STEP } from "../src/audio/Audio.ts";
import { Features } from "../src/audio/Features.ts";
import { pitchMovement } from "../src/audio/Pitch.ts";
import {
  Turns,
  scoreIndices,
  validateScores,
} from "../src/inference/Signature.ts";
import { expected } from "./graphs.mjs";
const tone = (n, f = 200) =>
  Float32Array.from(
    { length: n },
    (_, i) => 0.3 * Math.sin((2 * Math.PI * i * f) / 16000),
  );

test("ring wraps, evicts expired audio, and rejects missing offsets", () => {
  const r = new Ring(5);
  r.append(Float32Array.of(1, 2, 3));
  r.append(Float32Array.of(4, 5, 6));
  assert.deepEqual([...r.slice(1, 6)], [2, 3, 4, 5, 6]);
  assert.throws(() => r.slice(0, 1));
  r.append(Float32Array.of(7, 8, 9, 10, 11, 12));
  assert.deepEqual([...r.slice(7, 12)], [8, 9, 10, 11, 12]);
  assert.throws(() => r.slice(12, 13));
  assert.deepEqual([...decodePCM(Uint8Array.of(0, 128, 0, 64))], [-1, 0.5]);
});
test("LS-EEND logmel context is invariant to microphone chunk boundaries", () => {
  const audio = tone(48000),
    whole = new Features().push(audio);
  const chunks = new Features(),
    split = [];
  for (let i = 0; i < audio.length; i += 321)
    split.push(...chunks.push(audio.subarray(i, i + 321)));
  assert.equal(whole.length, 30);
  assert.deepEqual(whole, split);
  assert.equal(whole[0].length, 345);
  assert(whole[0].subarray(0, 8 * 23).every((x) => x === 0));
  assert(whole[0].some((x) => Math.abs(x) > 0.001));
  assert(whole.flatMap((x) => [...x]).every(Number.isFinite));
});
test("two solo seconds precede scoring, smoothing stays within a turn and hidden mass survives", () => {
  const turns = new Turns();
  let request;
  for (let i = 0; i < 20; i++) {
    request = turns.activity([3], i * STEP);
    if (i < 19) assert.equal(request, null);
  }
  assert.deepEqual(request, { start: 0, end: WINDOW, speaker: 1, turn: 1 });
  assert(turns.accept(request, expected));
  assert.deepEqual(turns.state.scores, expected);
  assert(
    Math.abs(
      scoreIndices.reduce((s, i) => s + turns.state.scores[i], 0) - 0.97,
    ) < 1e-8,
  );
  for (let i = 20; i < 25; i++) request = turns.activity([3], i * STEP);
  const changed = [...expected];
  changed[3] -= 0.1;
  changed[4] += 0.1;
  assert(turns.accept(request, changed));
  assert(Math.abs(turns.state.scores[3] - 0.46) < 1e-8);
  turns.activity([3, 1], 25 * STEP);
  assert.deepEqual(turns.state.speakers, [1, 2]);
  assert.equal(turns.state.scores, null);
  assert.equal(turns.accept(request, expected), false);
  turns.activity([1], 26 * STEP);
  assert.deepEqual(turns.state.speakers, [2]);
  turns.activity([], 27 * STEP);
  turns.activity([3], 28 * STEP);
  assert.deepEqual(turns.state.speakers, [1]);
  assert.throws(() => validateScores([1, 2]));
  assert.throws(() => validateScores(Array(9).fill(NaN)));
});
test("the last solo speaker keeps delayed scores through pauses until ten seconds of silence", () => {
  const turns = new Turns();
  let frame = 0;
  const next = (slots, eligible) => turns.activity(slots, frame++ * STEP, eligible);
  for (let i = 0; i < 19; i++) next(i === 10 ? [] : [1]);
  const first = next([1]);
  assert.ok(first, "a short pause inside the analysis window should allow a score");
  for (let i = 0; i < 15; i++) assert.equal(next([]), null);
  assert.ok(turns.accept(first, expected));
  assert.deepEqual(turns.state.speakers, [1]);
  assert.deepEqual(turns.state.scores, expected);
  assert.equal(next([1], false), null);
  assert.deepEqual(turns.state.scores, expected);
  for (let i = 0; i < 99; i++) assert.equal(next([]), null);
  assert.deepEqual(turns.state.scores, expected);
  next([]);
  assert.deepEqual(turns.state.speakers, []);
  assert.equal(turns.state.scores, null);
  assert.equal(turns.accept(first, expected), false);
});

test("a pending result cannot cross a speaker change, overlap, or a gap in the timeline", () => {
  for (const interruption of [[2], [1, 2], "gap"]) {
    const turns = new Turns();
    let request;
    for (let i = 0; i < 20; i++) request = turns.activity([1], i * STEP);
    assert.ok(request);
    if (interruption === "gap") turns.activity([1], 21 * STEP);
    else {
      turns.activity(interruption, 20 * STEP);
      turns.activity([1], 21 * STEP);
    }
    assert.equal(turns.accept(request, expected), false);
    assert.equal(turns.state.scores, null);
  }
});

test("flat pitch and a rising octave are distinguishable on voiced windows", () => {
  const flat = tone(WINDOW);
  assert(Math.abs(pitchMovement(flat)) < 0.1);
  flat.set(tone(WINDOW / 2, 400), WINDOW / 2);
  assert(Math.abs(pitchMovement(flat) - 12) < 0.5);
  assert.equal(pitchMovement(new Float32Array(WINDOW)), null);
});
