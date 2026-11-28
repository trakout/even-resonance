import * as ort from "onnxruntime-web/wasm";
import wasmUrl from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url";
import { Features } from "../audio/Features.ts";
import { Tagger, classify, type Graph } from "./Models.ts";
import { loadAsset, type Kind } from "./Assets.ts";
import { validateScores } from "./Signature.ts";

type Message =
  | { type: "init"; kind: Kind; file?: File }
  | { type: "pcm"; samples: Float32Array }
  | { type: "score"; samples: Float32Array };
let graph: Graph;
let tagger: Tagger;
const features = new Features();
const tensor = (data: Float32Array, dims: number[]) =>
  new ort.Tensor("float32", data, dims);
async function handle(msg: Message) {
  if (msg.type === "init") {
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.proxy = false;
    // ORT embeds the JS loader in this worker. Only the WASM binary needs a URL.
    ort.env.wasm.wasmPaths = { wasm: new URL(wasmUrl, import.meta.url).href };
    const bytes = await loadAsset(
      msg.kind,
      (text) => self.postMessage({ type: "status", text }),
      msg.file,
    );
    const session = await ort.InferenceSession.create(bytes, {
      executionProviders: ["wasm"],
      graphOptimizationLevel: "all",
    });
    graph = session as unknown as Graph;
    if (msg.kind === "speaker") tagger = new Tagger(graph, tensor);
    self.postMessage({ type: "ready" });
  } else if (msg.type === "pcm") {
    for (const frame of features.push(msg.samples)) {
      const t = performance.now(),
        activity = await tagger.step(frame);
      if (activity)
        self.postMessage({
          type: "activity",
          ...activity,
          ms: performance.now() - t,
        });
    }
    self.postMessage({ type: "consumed", samples: msg.samples.length });
  } else {
    const start = performance.now();
    const scores = await classify(graph, tensor, msg.samples);
    validateScores(scores);
    self.postMessage({ type: "scores", scores, ms: performance.now() - start });
  }
}
let work = Promise.resolve();
self.onmessage = ({ data }: { data: Message }) => {
  work = work
    .then(() => handle(data))
    .catch((error) =>
      self.postMessage({ type: "error", text: String(error.message || error) }),
    );
};
