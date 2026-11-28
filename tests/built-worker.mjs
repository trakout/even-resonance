// Exercise the exact worker module, WASM loader and binary from dist/ without
// a browser or network server. Local files stand in for the WebView's assets.
import {
  Worker,
  isMainThread,
  parentPort,
  workerData,
} from "node:worker_threads";
import { readdir } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import { fixtures, expected } from "./graphs.mjs";
if (!isMainThread) {
  globalThis.self = globalThis;
  globalThis.WorkerGlobalScope = class {};
  // The browser WASM loader uses XMLHttpRequest for file: URLs in this harness.
  globalThis.XMLHttpRequest = class {
    open(method, url) {
      assert.equal(method, "GET");
      this.url = new URL(url);
      assert.equal(this.url.protocol, "file:");
    }
    send() {
      this.response = Uint8Array.from(readFileSync(this.url)).buffer;
      this.status = 200;
      this.onload?.();
    }
  };
  globalThis.postMessage = (value) => parentPort.postMessage(value);
  globalThis.caches = {
    open: async () => ({ match: async () => new Response(workerData.weights) }),
  };
  await import(workerData.entry);
  parentPort.on("message", (data) => globalThis.onmessage({ data }));
} else {
  const weights = fixtures();
  const entry = (await readdir("dist/assets")).find((n) =>
    /^worker-.*\.js$/.test(n),
  );
  assert(entry, "Build the app before testing its worker");
  for (const kind of ["speaker", "emotion"]) {
    const worker = new Worker(new URL(import.meta.url), {
      workerData: {
        entry: pathToFileURL(resolve("dist/assets", entry)).href,
        weights: weights[kind],
      },
    });
    try {
      const reply = await new Promise((resolveReply, reject) => {
        const timer = setTimeout(
          () => reject(Error("Worker did not finish: " + kind)),
          15000,
        );
        worker.on("error", (err) => {
          clearTimeout(timer);
          reject(err);
        });
        worker.on("message", (r) => {
          if (r.type === "error") {
            clearTimeout(timer);
            reject(Error(r.text));
          }
          if (r.type === "ready") {
            const samples = Float32Array.from(
              { length: 32000 },
              (_, i) => 0.25 * Math.sin(i * 0.06),
            );
            worker.postMessage(
              { type: kind === "speaker" ? "pcm" : "score", samples },
              [samples.buffer],
            );
          }
          if (r.type === "activity" || r.type === "scores") {
            clearTimeout(timer);
            resolveReply(r);
          }
        });
        worker.postMessage({
          type: "init",
          kind,
        });
      });
      if (kind === "speaker") assert.deepEqual(reply.slots, [1]);
      else
        assert(reply.scores.every((n, i) => Math.abs(n - expected[i]) < 1e-6));
      console.log(
        "Built " + kind + " worker loaded packaged WASM and processed audio",
      );
    } finally {
      await worker.terminate();
    }
  }
}
