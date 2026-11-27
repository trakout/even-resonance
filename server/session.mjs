import { timingSafeEqual } from "node:crypto";
import { performance } from "node:perf_hooks";
import { Features } from "../src/audio/Features.ts";
import { Ring, decodePCM, WINDOW, RATE } from "../src/audio/Audio.ts";
import { Tagger, classify } from "../src/inference/Models.ts";
import { validateScores } from "../src/inference/Signature.ts";

// All raw buffers and recurrent state belong to one connection.
export function connect(socket, { key, models, tensor, claim, release }) {
  let mode = null,
    ring = new Ring(5 * RATE),
    tagger,
    features;
  let queued = 0,
    work = Promise.resolve(),
    scoring = false,
    closed = false,
    owned = false;
  const send = (value) => {
    if (!closed) socket.send(JSON.stringify(value));
  };
  const stop = (reason) => {
    if (closed) return;
    send({ type: "error", text: reason });
    socket.close(1008, reason.slice(0, 100));
    cleanup();
  };
  function cleanup() {
    if (closed) return;
    closed = true;
    ring = null;
    tagger = null;
    features = null;
    clearTimeout(timer);
    if (owned) release();
  }
  let timer = setTimeout(() => stop("Authentication timed out"), 5000);
  function watchdog() {
    clearTimeout(timer);
    timer = setTimeout(() => stop("Session expired"), 15000);
  }
  socket.on("close", cleanup);
  socket.on("error", cleanup);
  socket.on("message", (data, binary) => {
    if (closed) return;
    try {
      if (!mode) {
        if (binary || data.length > 1024)
          throw Error("Expected session authentication");
        const msg = JSON.parse(data.toString());
        const token = Buffer.from(typeof msg.key === "string" ? msg.key : "");
        if (
          msg.type !== "start" ||
          msg.version !== 1 ||
          !["hybrid", "server"].includes(msg.mode) ||
          token.length !== key.length ||
          !timingSafeEqual(token, key)
        )
          throw Error("Invalid session credentials");
        if (!claim()) throw Error("Server already has an active session");
        owned = true;
        mode = msg.mode;
        if (mode === "server") {
          tagger = new Tagger(models.speaker, tensor);
          features = new Features();
        }
        watchdog();
        send({ type: "ready" });
        return;
      }
      if (binary) {
        if (
          data.length <= 8 ||
          data.length > 32008 ||
          (data.length - 8) % 2 ||
          data.readDoubleLE(0) !== ring.end
        )
          throw Error("Invalid audio sequence");
        const samples = decodePCM(data.subarray(8));
        ring.append(samples);
        watchdog();
        if (mode === "server") {
          queued += samples.length;
          if (queued > 24000) throw Error("Server diarization fell behind");
          work = work
            .then(async () => {
              if (closed) return;
              for (const frame of features.push(samples)) {
                const t = performance.now(),
                  a = await tagger.step(frame);
                if (closed) return;
                if (a)
                  send({ type: "activity", ...a, ms: performance.now() - t });
              }
              queued -= samples.length;
            })
            .catch(() => stop("Speaker inference failed"));
        }
      } else {
        if (data.length > 512) throw Error("Invalid score request");
        const req = JSON.parse(data.toString());
        if (
          req.type !== "score" ||
          !Number.isSafeInteger(req.start) ||
          !Number.isSafeInteger(req.end) ||
          req.end - req.start !== WINDOW ||
          scoring
        )
          throw Error("Invalid score window");
        const audio = ring.slice(req.start, req.end),
          t = performance.now();
        scoring = true;
        classify(models.emotion, tensor, audio)
          .then((scores) => {
            validateScores(scores);
            send({ type: "scores", scores, ms: performance.now() - t });
          })
          .catch(() => stop("Emotion inference failed"))
          .finally(() => {
            scoring = false;
          });
      }
    } catch (e) {
      stop(e.message || "Invalid session");
    }
  });
}
