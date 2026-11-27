import { defineConfig, normalizePath, transformWithEsbuild } from "vite";
import { createReadStream, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
const sdkPackage = "@evenrealities/even_hub_sdk";
const sdkEntry = normalizePath(fileURLToPath(import.meta.resolve(sdkPackage)));
// Keep ORT's matching Emscripten loader and WASM binary in the app. The
// WebView never has to execute code downloaded with the model weights.
const files = ["ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"];
const filePath = (name) => resolve("node_modules/onnxruntime-web/dist", name);
export default defineConfig({
  base: "./",
  worker: { format: "es" },
  build: { target: "es2022" },
  optimizeDeps: { exclude: [sdkPackage] },
  plugins: [
    {
      name: "even-sdk-audio-privacy",
      enforce: "pre",
      transform(code, id) {
        // The SDK logs entire microphone events. Strip its console calls before
        // bundling, including in the dev simulator. App diagnostics stay available.
        if (id.split("?")[0] === sdkEntry)
          return transformWithEsbuild(code, sdkEntry, { drop: ["console"] });
      },
    },
    {
      name: "local-onnx-runtime",
      configureServer(server) {
        server.middlewares.use("/runtime", (req, res, next) => {
          const name = req.url?.slice(1).split("?")[0];
          if (!files.includes(name)) return next();
          res.setHeader(
            "Content-Type",
            name.endsWith(".wasm") ? "application/wasm" : "text/javascript",
          );
          createReadStream(filePath(name)).pipe(res);
        });
      },
      generateBundle() {
        for (const name of files)
          this.emitFile({
            type: "asset",
            fileName: "runtime/" + name,
            source: readFileSync(filePath(name)),
          });
      },
    },
  ],
});
