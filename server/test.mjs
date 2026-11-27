import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import * as ort from "onnxruntime-node";
import { connect } from "./session.mjs";
import { fixtures, expected } from "../tests/graphs.mjs";
class Socket extends EventEmitter {
  messages = [];
  closed = false;
  send(raw) {
    const r = JSON.parse(raw);
    this.messages.push(r);
    this.emit(r.type === "error" ? "refused" : r.type, r);
  }
  close() {
    this.closed = true;
    this.emit("close");
  }
  json(data) {
    this.emit("message", Buffer.from(JSON.stringify(data)), false);
  }
  pcm(start, count) {
    const buf = Buffer.alloc(8 + count * 2);
    buf.writeDoubleLE(start);
    this.emit("message", buf, true);
  }
}
const key = "0123456789abcdef0123456789abcdef";
const start = { type: "start", version: 1, mode: "hybrid", key };
const options = {
  key: Buffer.from(key),
  tensor: (v, d) => new ort.Tensor("float32", v, d),
  claim: () => true,
  release: () => {},
};
test("native CPU server authenticates, scores only bounded ordered PCM and erases session on close", async () => {
  const graphs = fixtures();
  const models = {
    speaker: await ort.InferenceSession.create(graphs.speaker),
    emotion: await ort.InferenceSession.create(graphs.emotion),
  };
  try {
    const rejected = new Socket();
    connect(rejected, { ...options, models });
    rejected.json({ ...start, key: "incorrect" });
    assert(rejected.closed);
    const socket = new Socket();
    let released = 0;
    connect(socket, { ...options, models, release: () => released++ });
    socket.json(start);
    assert.equal(socket.messages[0].type, "ready");
    socket.pcm(0, 16000);
    socket.pcm(16000, 16000);
    const score = once(socket, "scores");
    socket.json({ type: "score", start: 0, end: 32000 });
    const [result] = await score;
    assert(result.scores.every((n, i) => Math.abs(n - expected[i]) < 1e-6));
    socket.pcm(0, 10);
    assert(socket.closed);
    assert.equal(released, 1);
    const full = new Socket();
    connect(full, { ...options, models });
    full.json({ ...start, mode: "server" });
    const pending = once(full, "activity");
    for (let i = 0; i < 12; i++) full.pcm(i * 1600, 1600);
    const [activity] = await pending;
    assert.deepEqual(activity.slots, [1]);
    assert.equal(activity.start, 0);
    full.close();
  } finally {
    await models.speaker.release();
    await models.emotion.release();
  }
});
