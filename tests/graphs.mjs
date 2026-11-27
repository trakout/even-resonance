// Deterministic ONNX fixtures exercise the real runtimes and tensor interfaces.
// These deliberately constant classifiers are never included in the app.
import { createRequire } from "node:module";
import { stateShapes } from "../src/inference/Models.ts";
const require = createRequire(import.meta.url);
const {
  onnx,
} = require("../node_modules/onnxruntime-web/lib/onnxjs/ort-schema/protobuf/onnx.js");
const descriptor = (name, dims) => ({
  name,
  type: {
    tensorType: {
      elemType: 1,
      shape: {
        dim: dims.map((n) =>
          typeof n === "string" ? { dimParam: n } : { dimValue: n },
        ),
      },
    },
  },
});
const constant = (name, dims, values) => ({
  name,
  dataType: 1,
  dims,
  floatData: values,
});
function graph(inputs, outputs, initializer, node) {
  return onnx.ModelProto.encode(
    onnx.ModelProto.fromObject({
      irVersion: 8,
      opsetImport: [{ version: 17 }],
      graph: {
        name: "runtime_contract",
        input: inputs,
        output: outputs,
        initializer,
        node,
      },
    }),
  ).finish();
}
export const expected = [0.08, 0.02, 0.05, 0.5, 0.15, 0.02, 0.05, 0.12, 0.01];
export function fixtures() {
  const ids = Object.entries(stateShapes);
  const speaker = graph(
    [
      descriptor("frame", [1, 1, 345]),
      descriptor("ingest", [1]),
      descriptor("decode", [1]),
      ...ids.map(([n, d]) => descriptor(n, d)),
    ],
    [
      descriptor("full_logits", [1, 6]),
      ...ids.map(([n, d]) => descriptor(n + "_out", d)),
    ],
    [constant("full_logits", [1, 6], [-4, 4, -4, -4, -4, -4])],
    ids.map(([n]) => ({
      opType: "Identity",
      input: [n],
      output: [n + "_out"],
    })),
  );
  const emotion = graph(
    [descriptor("audio", [1, "samples"])],
    [descriptor("scores", [1, 9])],
    [constant("scores", [1, 9], expected)],
    [],
  );
  return { speaker, emotion };
}
