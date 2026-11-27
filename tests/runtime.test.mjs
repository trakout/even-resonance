import test from "node:test";
import assert from "node:assert/strict";
import * as wasm from "onnxruntime-web";
import { Tagger, classify } from "../src/inference/Models.ts";
import { fixtures, expected } from "./graphs.mjs";
test("packaged ONNX Web WASM evaluates recurrent state, lookahead and nine emotion outputs", async () => {
  wasm.env.wasm.numThreads = 1;
  const weights = fixtures(),
    tensor = (v, d) => new wasm.Tensor("float32", v, d);
  const speaker = await wasm.InferenceSession.create(weights.speaker, {
    executionProviders: ["wasm"],
  });
  const emotion = await wasm.InferenceSession.create(weights.emotion, {
    executionProviders: ["wasm"],
  });
  try {
    const tagger = new Tagger(speaker, tensor),
      frame = new Float32Array(345);
    for (let i = 0; i < 9; i++) assert.equal(await tagger.step(frame), null);
    assert.deepEqual(await tagger.step(frame), {
      start: 0,
      slots: [1],
      eligible: true,
    });
    const scores = await classify(emotion, tensor, new Float32Array(32000));
    assert(scores.every((v, i) => Math.abs(v - expected[i]) < 1e-6));
  } finally {
    await speaker.release();
    await emotion.release();
  }
});
