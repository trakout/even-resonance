import * as ort from "onnxruntime-web/wasm";
import wasmUrl from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url";
import { ParakeetModel } from "parakeet.js/parakeet";
import {
  cachedAsset,
  captionKinds,
  verifiedModelFile,
  type Kind,
} from "./Assets.ts";

type Message =
  | { type: "load"; files: Partial<Record<Kind, File>> }
  | { type: "speech"; samples: Float32Array };

let model: ParakeetModel;
self.onmessage = async ({ data }: MessageEvent<Message>) => {
  try {
    if (data.type === "load") {
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.proxy = false;
      ort.env.wasm.wasmPaths = { wasm: new URL(wasmUrl, import.meta.url).href };
      const urls: string[] = [];
      try {
        for (const kind of captionKinds) {
          const file = data.files[kind];
          // Cached files were verified during installation. Verify manual inputs too.
          const blob = file
            ? await verifiedModelFile(kind, file)
            : await (await cachedAsset(kind)).blob();
          urls.push(URL.createObjectURL(blob));
        }
        model = await ParakeetModel.fromUrls({
          encoderUrl: urls[0],
          decoderUrl: urls[1],
          tokenizerUrl: urls[2],
          backend: "wasm",
          cpuThreads: 1,
          preprocessorBackend: "js",
          nMels: 128,
        });
      } finally {
        urls.forEach((url) => URL.revokeObjectURL(url));
      }
      self.postMessage({ type: "ready" });
    } else {
      const result = await model.transcribe(data.samples, 16000, {
        returnTimestamps: false,
        returnConfidences: false,
        enableProfiling: false,
      });
      self.postMessage({ type: "caption", text: result.utterance_text.trim() });
    }
  } catch (e) {
    self.postMessage({
      type: "error",
      text: e instanceof Error ? e.message : String(e),
    });
  }
};
