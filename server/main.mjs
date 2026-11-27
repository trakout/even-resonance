import { createServer } from "node:https";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { WebSocketServer } from "ws";
import * as ort from "onnxruntime-node";
import { connect } from "./session.mjs";

const env = process.env;
if (
  !env.TLS_CERT ||
  !env.TLS_KEY ||
  !env.RESONANCE_KEY ||
  env.RESONANCE_KEY.length < 16 ||
  !env.ALLOWED_ORIGINS
)
  throw Error(
    "Set TLS_CERT, TLS_KEY, RESONANCE_KEY (16+ characters) and ALLOWED_ORIGINS",
  );
const origins = new Set(env.ALLOWED_ORIGINS.split(",").map((s) => s.trim()));
const dir = env.MODEL_DIR || "models";
const config = JSON.parse(
  await readFile(new URL("../models.json", import.meta.url)),
);
const opts = {
  executionProviders: ["cpu"],
  intraOpNumThreads: 2,
  interOpNumThreads: 1,
};
const models = {};
for (const [role, asset] of Object.entries(config))
  models[role] = await ort.InferenceSession.create(
    resolve(dir, asset.file),
    opts,
  );
const server = createServer(
  { cert: await readFile(env.TLS_CERT), key: await readFile(env.TLS_KEY) },
  (req, res) => {
    res.writeHead(req.url === "/health" ? 200 : 404, {
      "content-type": "text/plain",
    });
    res.end(req.url === "/health" ? "Resonance ready" : "Unknown path");
  },
);
const ws = new WebSocketServer({
  noServer: true,
  maxPayload: 32008,
  perMessageDeflate: false,
});
let active = false;
server.on("upgrade", (req, socket, head) => {
  if (
    req.url !== "/session" ||
    !origins.has(req.headers.origin) ||
    ws.clients.size >= 4
  ) {
    socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
    return;
  }
  ws.handleUpgrade(req, socket, head, (peer) => ws.emit("connection", peer));
});
ws.on("connection", (socket) =>
  connect(socket, {
    key: Buffer.from(env.RESONANCE_KEY),
    models,
    tensor: (data, dims) => new ort.Tensor("float32", data, dims),
    claim: () => {
      if (active) return false;
      active = true;
      return true;
    },
    release: () => {
      active = false;
    },
  }),
);
server.listen(Number(env.PORT || 8443), env.HOST || "0.0.0.0", () =>
  console.log("Resonance server ready"),
);
