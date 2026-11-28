import { defineConfig, normalizePath, transformWithEsbuild } from "vite";
import { fileURLToPath } from "node:url";
const sdkPackage = "@evenrealities/even_hub_sdk";
const sdkEntry = normalizePath(fileURLToPath(import.meta.resolve(sdkPackage)));
export default defineConfig({
  base: "./",
  worker: { format: "es" },
  build: { target: "es2022" },
  // Vite discovers worker imports after the first tap unless prebundled on startup.
  optimizeDeps: { include: ["onnxruntime-web/wasm"], exclude: [sdkPackage] },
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
  ],
});
