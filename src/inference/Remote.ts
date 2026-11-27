import type { Request } from "./Signature.ts";

export type Mode = "phone" | "hybrid" | "server";
type Result = {
  type: string;
  start: number;
  slots: number[];
  eligible: boolean;
  scores: number[];
  ms: number;
  text?: string;
};
export class Remote {
  private socket: WebSocket;
  ready: Promise<void>;
  private offset = 0;
  private closed = false;
  constructor(
    origin: string,
    key: string,
    mode: Mode,
    event: (r: Result) => void,
    fail: (m: string) => void,
  ) {
    const url = new URL(origin);
    if (url.protocol !== "https:" || url.origin !== origin)
      throw new Error("Enter the exact HTTPS origin of your server");
    if (key.length < 16) throw new Error("Enter the server access key");
    url.protocol = "wss:";
    url.pathname = "/session";
    this.socket = new WebSocket(url);
    this.ready = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => this.socket.close(), 20000);
      this.socket.onopen = () =>
        this.socket.send(
          JSON.stringify({ type: "start", version: 1, mode, key }),
        );
      this.socket.onmessage = ({ data }) => {
        try {
          const msg = JSON.parse(data);
          if (msg.type === "ready") {
            clearTimeout(timeout);
            resolve();
          } else if (msg.type === "error")
            throw Error(msg.text || "Server rejected the session");
          else event(msg);
        } catch (error) {
          const why = String((error as Error).message);
          reject(error);
          fail(why);
        }
      };
      this.socket.onclose = () => {
        clearTimeout(timeout);
        const reason = "Server disconnected. Start a new session to reconnect.";
        reject(new Error(reason));
        if (!this.closed) fail(reason);
      };
      this.socket.onerror = () => {
        clearTimeout(timeout);
        reject(new Error("Could not connect to the configured server"));
      };
    });
  }
  push(bytes: Uint8Array) {
    if (
      this.socket.readyState !== WebSocket.OPEN ||
      this.socket.bufferedAmount > 48000
    )
      throw Error("Server audio stream interrupted");
    const packet = new Uint8Array(8 + bytes.length);
    new DataView(packet.buffer).setFloat64(0, this.offset, true);
    packet.set(bytes, 8);
    this.socket.send(packet);
    this.offset += bytes.length / 2;
  }
  score(request: Request) {
    this.socket.send(
      JSON.stringify({ type: "score", start: request.start, end: request.end }),
    );
  }
  close() {
    this.closed = true;
    this.socket.close();
  }
}
