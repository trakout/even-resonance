import { readFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import { resolve } from "node:path";
import { cpus } from "node:os";
import * as ort from "onnxruntime-node";
import { matchedFrames, countPairs } from "./quality.mjs";
import { Features } from "../src/audio/Features.ts";
import { audible, decodePCM, Ring, RATE, STEP } from "../src/audio/Audio.ts";
import { wavData } from "../src/audio/Wav.ts";
import { Tagger, classify } from "../src/inference/Models.ts";
import { Turns, validateScores } from "../src/inference/Signature.ts";

// Input is an explicitly supplied evaluation recording. Only aggregate metrics
// go to stdout. Change EMOTION_MODEL to compare a compatible Large graph.
const path = process.argv[2];
if (!path)
  throw Error(
    "Usage: node server/benchmark.mjs evaluation.wav [reference.json]",
  );
const bytes = await readFile(path);
const clip = await wavData(new Blob([bytes]));
const audio = decodePCM(new Uint8Array(await clip.arrayBuffer()));
const cfg = JSON.parse(
  await readFile(new URL("../models.json", import.meta.url)),
);
const opts = {
  executionProviders: ["cpu"],
  intraOpNumThreads: 4,
  interOpNumThreads: 1,
};
const modelDir = process.env.MODEL_DIR || "models";
const begin = performance.now();
const tagGraph = await ort.InferenceSession.create(
  resolve(modelDir, cfg.speaker.file),
  opts,
);
const emotionPath =
  process.env.EMOTION_MODEL || resolve(modelDir, cfg.emotion.file);
const emotion = await ort.InferenceSession.create(emotionPath, opts);
const coldMs = performance.now() - begin;
const tensor = (data, dims) => new ort.Tensor("float32", data, dims);
const tagger = new Tagger(tagGraph, tensor),
  feats = new Features(),
  ring = new Ring(5 * RATE),
  turns = new Turns();
const refPath = process.argv[3];
const refs = refPath ? JSON.parse(await readFile(refPath, "utf8")) : [];
const stats = {
  miss: 0,
  falseAlarm: 0,
  confusion: 0,
  referenceSpeakerFrames: 0,
  eligibleSolo: 0,
  displayed: 0,
  correctSpeaker: 0,
};
const classes = [0, 1, 2, 3, 4, 6, 7],
  confusion = Array.from({ length: 9 }, () => Array(9).fill(0));
const times = { speaker: [], emotion: [] };
const started = performance.now();
const cpu = process.cpuUsage();
const pairs = new Map();
let pairedSpeakerFrames = 0;
let tagged = 0,
  windows = 0;
for (let i = 0; i < audio.length; i += STEP) {
  const chunk = audio.subarray(i, i + STEP);
  ring.append(chunk);
  for (const f of feats.push(chunk)) {
    const t = performance.now();
    const act = await tagger.step(f);
    times.speaker.push(performance.now() - t);
    if (!act) continue;
    tagged++;
    const end = act.start + STEP;
    const activeSlots = audible(ring.slice(act.start, end)) ? act.slots : [];
    const req = turns.activity(activeSlots, act.start, act.eligible);
    if (req) {
      const t = performance.now();
      const scores = await classify(
        emotion,
        tensor,
        ring.slice(req.start, req.end),
      );
      times.emotion.push(performance.now() - t);
      validateScores(scores);
      turns.accept(req, scores);
      windows++;
    }
    if (refPath) {
      // A held display during a pause is not a diarization prediction.
      const observed = activeSlots.length ? turns.state.speakers : [];
      const refsNow = refs.filter(
        (r) => r.start <= act.start / RATE && r.end > act.start / RATE,
      );
      const expected = refsNow.map((r) => r.speaker);
      countPairs(pairs, expected, observed);
      pairedSpeakerFrames += Math.min(expected.length, observed.length);
      const same = observed.filter((s) => expected.includes(s)).length;
      stats.referenceSpeakerFrames += expected.length;
      stats.miss += Math.max(0, expected.length - observed.length);
      stats.falseAlarm += Math.max(0, observed.length - expected.length);
      stats.confusion += Math.min(observed.length, expected.length) - same;
      if (expected.length === 1) stats.eligibleSolo++;
      if (turns.state.scores && observed.length === 1) {
        stats.displayed++;
        if (expected.length === 1 && same === 1) {
          stats.correctSpeaker++;
          const label = refsNow[0].emotion;
          if (classes.includes(label) && req) {
            const scores = turns.state.scores;
            confusion[label][scores.indexOf(Math.max(...scores))]++;
          }
        }
      }
    }
  }
}
const pct = (v, p) =>
  v.length ? [...v].sort((a, b) => a - b)[Math.ceil(v.length * p) - 1] : null;
const duration = audio.length / RATE,
  elapsed = (performance.now() - started) / 1000,
  usage = process.cpuUsage(cpu);
const quality = refPath
  ? {
      ...stats,
      der:
        (stats.miss +
          stats.falseAlarm +
          pairedSpeakerFrames -
          matchedFrames(pairs)) /
        Math.max(1, stats.referenceSpeakerFrames),
      attributedFrameError:
        (stats.miss + stats.falseAlarm + stats.confusion) /
        Math.max(1, stats.referenceSpeakerFrames),
      correctAttribution: stats.displayed
        ? stats.correctSpeaker / stats.displayed
        : null,
      soloCoverage: stats.eligibleSolo
        ? stats.correctSpeaker / stats.eligibleSolo
        : null,
      perClass: classes.map((index) => {
        const tp = confusion[index][index],
          actual = confusion[index].reduce((a, b) => a + b, 0);
        const predicted = confusion.reduce((n, row) => n + row[index], 0);
        return {
          index,
          support: actual,
          precision: predicted ? tp / predicted : null,
          recall: actual ? tp / actual : null,
          f1: actual + predicted ? (2 * tp) / (actual + predicted) : null,
        };
      }),
    }
  : undefined;
console.log(
  JSON.stringify(
    {
      cpu: cpus()[0]?.model,
      platform: process.platform,
      arch: process.arch,
      ort: ort.env.versions.node,
      threads: 4,
      checkpoint: emotionPath,
      mode: "serial unpaced replay",
      duration,
      tagged,
      windows,
      coldMs,
      wallRTF: elapsed / duration,
      cpuSeconds: (usage.user + usage.system) / 1e6,
      peakRSSKiB: process.resourceUsage().maxRSS,
      warmMs: Object.fromEntries(
        Object.entries(times).map(([k, v]) => [
          k,
          { p50: pct(v.slice(1), 0.5), p95: pct(v.slice(1), 0.95) },
        ]),
      ),
      quality,
    },
    null,
    2,
  ),
);
