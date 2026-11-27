import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import * as ort from "onnxruntime-web";
import { createRequire } from "node:module";
import { Tagger, classify } from "../src/inference/Models.ts";
import { Features } from "../src/audio/Features.ts";
import { validateScores } from "../src/inference/Signature.ts";
const native = createRequire(
  new URL("../server/package.json", import.meta.url),
)("onnxruntime-node");
ort.env.wasm.numThreads = 1;
const models = JSON.parse(
  await readFile(new URL("../models.json", import.meta.url)),
);
const dir = process.env.MODEL_DIR || "models";
const audio = Float32Array.from(
  { length: 32000 },
  (_, i) => 0.15 * Math.sin(i * 0.09) + 0.04 * Math.cos(i * 0.22),
);
const features = new Features().push(audio);
for (const kind of ["speaker", "emotion"]) {
  const bytes = await readFile(resolve(dir, models[kind].file));
  const web = await ort.InferenceSession.create(bytes, {
    executionProviders: ["wasm"],
  });
  const cpu = await native.InferenceSession.create(bytes, {
    executionProviders: ["cpu"],
    intraOpNumThreads: 4,
  });
  try {
    const wt = (v, d) => new ort.Tensor("float32", v, d),
      nt = (v, d) => new native.Tensor("float32", v, d);
    if (kind === "speaker") {
      const w = new Tagger(web, wt),
        n = new Tagger(cpu, nt);
      for (const frame of features)
        assert.deepEqual(await w.step(frame), await n.step(frame));
    } else {
      const w = await classify(web, wt, audio),
        n = await classify(cpu, nt, audio);
      validateScores(w);
      validateScores(n);
      assert(
        Math.max(...w.map((v, i) => Math.abs(v - n[i]))) < 0.015,
        "Native / WASM probabilities differ",
      );
    }
    console.log("Pinned " + kind + " graph ran on CPU and WebAssembly");
  } finally {
    await web.release();
    await cpu.release();
  }
}
