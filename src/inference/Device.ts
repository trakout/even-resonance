import type { Kind } from "./Assets.ts";
type Reply = {
  type: string;
  text?: string;
  start: number;
  slots: number[];
  eligible: boolean;
  samples: number;
  scores: number[];
  ms: number;
};
export class Device {
  private worker: Worker;
  ready: Promise<void>;
  private abort: (error: Error) => void = () => {};
  private queued = 0;
  constructor(
    kind: Kind,
    status: (s: string) => void,
    event: (r: Reply) => void,
    fail: (s: string) => void,
    file?: File,
  ) {
    this.worker = new Worker(new URL("./worker.ts", import.meta.url), {
      type: "module",
    });
    this.ready = new Promise((resolve, reject) => {
      this.abort = reject;
      const failure = (msg: string) => {
        reject(new Error(msg));
        fail(msg);
      };
      this.worker.onerror = (e) =>
        failure(e.message || "Inference worker stopped");
      this.worker.onmessage = ({ data }: MessageEvent<Reply>) => {
        if (data.type === "ready") resolve();
        else if (data.type === "error") failure(data.text || "Model error");
        else if (data.type === "status") status(data.text || "");
        else if (data.type === "consumed") this.queued -= data.samples;
        else event(data);
      };
    });
    this.worker.postMessage({
      type: "init",
      kind,
      file,
      runtime: new URL("./runtime/", document.baseURI).href,
    });
  }
  push(samples: Float32Array) {
    this.queued += samples.length;
    if (this.queued > 24000)
      throw new Error(
        "Speaker tracking fell behind. Restart or select the server in Settings.",
      );
    this.worker.postMessage({ type: "pcm", samples }, [
      samples.buffer as ArrayBuffer,
    ]);
  }
  score(samples: Float32Array) {
    this.worker.postMessage({ type: "score", samples }, [
      samples.buffer as ArrayBuffer,
    ]);
  }
  close() {
    this.abort(new Error("Session ended"));
    this.worker.terminate();
  }
}
