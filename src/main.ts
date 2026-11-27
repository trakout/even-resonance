import "./style.css";
import { waitForEvenAppBridge } from "@evenrealities/even_hub_sdk";
import { Session, blank, type Frame } from "./inference/Session.ts";
import { Lens, lensText } from "./glasses/Lens.ts";
import { labels, scoreIndices } from "./inference/Signature.ts";
import { wavData } from "./audio/Wav.ts";
import type { Mode } from "./inference/Remote.ts";
import {
  installModel,
  installedModels,
  kinds,
  modelCache,
  modelSize,
  names,
  type Kind,
} from "./inference/Assets.ts";

const el = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById(id) as T;
const input = (id: string) => el<HTMLInputElement>(id);
const mode = el<HTMLSelectElement>("mode");
const button = el<HTMLButtonElement>("start");
const downloadButton = el<HTMLButtonElement>("download");
let installed: Kind[] = [],
  checked = false,
  installing = false;
let modelMessage = "",
  refreshId = 0;
const modelFile = (kind: Kind) => input(kind + "-file").files?.[0];
function requiredModels(): Kind[] {
  if (mode.value === "server") return [];
  return mode.value === "phone" ? kinds : ["speaker"];
}
const missingModels = () =>
  requiredModels().filter((kind) => !installed.includes(kind));
const needsSetup = () => missingModels().some((kind) => !modelFile(kind));
const mb = (bytes: number) => Math.ceil(bytes / 1e6);

function showSetup() {
  const missing = missingModels();
  el("model-setup").hidden = mode.value === "server";
  downloadButton.hidden = !checked || !missing.length;
  downloadButton.textContent = installing
    ? "Saving…"
    : missing.some(modelFile)
      ? "Save models"
      : "Download models";
  const total = missing.reduce((sum, kind) => sum + modelSize(kind), 0);
  el("model-status").textContent =
    modelMessage ||
    (!checked
      ? "Checking this phone…"
      : missing.length
        ? missing.map((kind) => names[kind]).join(" and ") +
          " · " +
          mb(total) +
          " MB to save"
        : "Ready for offline use on this phone.");
  render(last);
}

async function refreshModels() {
  if (installing) return;
  const id = ++refreshId;
  try {
    const found = await installedModels(await modelCache());
    if (id !== refreshId) return;
    installed = found;
    modelMessage = "";
  } catch (error) {
    if (id !== refreshId) return;
    installed = [];
    modelMessage = (error as Error).message;
  }
  checked = true;
  showSetup();
}

downloadButton.onclick = async () => {
  if (installing || phase !== "idle") return;
  ++refreshId;
  installing = true;
  modelMessage = "Preparing model storage…";
  showSetup();
  // The host decides whether to grant an origin protection from automatic eviction.
  void navigator.storage?.persist?.().catch(() => false);
  try {
    const cache = await modelCache();
    installed = await installedModels(cache);
    for (const kind of missingModels()) {
      const total = mb(modelSize(kind));
      let lastMB = -1;
      const progress = (bytes: number) => {
        const done = Math.floor(bytes / 1e6);
        if (lastMB === done) return;
        lastMB = done;
        el("model-status").textContent =
          `Saving ${names[kind]} · ${done} / ${total} MB`;
      };
      progress(0);
      await installModel(cache, kind, progress, modelFile(kind));
      installed.push(kind);
      input(kind + "-file").value = "";
    }
    installed = await installedModels(cache);
    modelMessage = "";
  } catch (error) {
    modelMessage = (error as Error).message;
  } finally {
    installing = false;
    showSetup();
  }
};
const status = (s: string) => {
  el("status").textContent = s;
};
let phase: "idle" | "loading" | "live" = "idle",
  lens: Lens | null = null,
  current: Session | null = null;
let last = blank(),
  liveMic = false,
  epoch = 0,
  timer: ReturnType<typeof setTimeout> | undefined;
let watchdog: ReturnType<typeof setTimeout> | undefined;
function expectAudio() {
  clearTimeout(watchdog);
  watchdog = setTimeout(
    () => stop("Microphone stream stopped. Start again to reconnect."),
    5000,
  );
}
let micWork = Promise.resolve();
function mic(on: boolean) {
  const op = micWork.then(async () => {
    if (lens && !(await lens.mic(on)) && on)
      throw Error("G2 microphone did not open");
  });
  micWork = op.catch(() => {});
  return op;
}
for (const label of labels) {
  const row = document.createElement("div");
  row.className = "row";
  const name = document.createElement("span");
  name.textContent = label;
  const track = document.createElement("div");
  track.className = "track";
  const fill = document.createElement("div");
  fill.className = "fill";
  track.append(fill);
  const num = document.createElement("span");
  num.className = "num";
  row.append(name, track, num);
  el("bars").append(row);
}
function render(frame: Frame) {
  last = frame;
  const live = phase === "live";
  el("speaker").textContent =
    frame.speakers.map((s) => "S" + s).join(" + ") ||
    (live ? "Listening" : "Listening off");
  for (const [i, row] of Array.from(el("bars").children).entries()) {
    const v = frame.scores?.[scoreIndices[i]];
    (row.querySelector(".fill") as HTMLElement).style.width =
      (v === undefined ? 0 : v * 100) + "%";
    row.querySelector(".num")!.textContent =
      v === undefined ? "—" : Math.round(v * 100) + "%";
  }
  const pitch = el("pitch");
  pitch.hidden = frame.pitch === null;
  if (frame.pitch !== null)
    pitch.textContent =
      "Pitch " +
      (frame.pitch >= 0 ? "+" : "") +
      frame.pitch.toFixed(1) +
      " semitones across this window";
  const ms = (v: number | null) => (v === null ? "—" : Math.round(v) + " ms");
  el("timing").textContent =
    "ID " +
    ms(frame.speakerMs) +
    " · Emotion " +
    ms(frame.emotionMs) +
    (frame.skipped ? " · Skipped " + frame.skipped : "");
  el("badge").textContent =
    phase === "live"
      ? "Listening"
      : phase === "loading"
        ? "Preparing"
        : "Standby";
  button.textContent =
    phase === "live"
      ? "Pause listening"
      : phase === "loading"
        ? "Cancel"
        : "Start listening";
  button.disabled = phase === "idle" && (installing || needsSetup());
  downloadButton.disabled = installing || phase !== "idle";
  el<HTMLFieldSetElement>("choices").disabled = installing || phase !== "idle";
  lens?.draw(
    lensText(
      frame,
      live
        ? "Listening"
        : phase === "loading"
          ? "Preparing models"
          : needsSetup()
            ? "Set up models on phone"
            : "Tap to start",
    ),
  );
}
function stop(why = "Paused") {
  epoch++;
  current?.close();
  current = null;
  clearTimeout(timer);
  clearTimeout(watchdog);
  if (liveMic) {
    liveMic = false;
    void mic(false);
  }
  phase = "idle";
  status(why);
  render(blank());
  if (!document.hidden) void refreshModels();
}
async function start() {
  if (phase !== "idle") {
    stop();
    return;
  }
  if (installing || needsSetup()) {
    status("Open Resonance on your phone to finish model setup.");
    void refreshModels();
    return;
  }
  const file = input("wav").files?.[0];
  if (!file && !lens) {
    status("Connect your G2 or choose a test WAV in Session settings.");
    return;
  }
  const id = ++epoch;
  phase = "loading";
  status("Preparing models");
  render(blank());
  let warning = "";
  try {
    const session = new Session(
      {
        mode: mode.value as Mode,
        origin: input("origin").value.trim(),
        key: input("key").value,
        pitch: input("pitch-toggle").checked,
        speakerFile: input("speaker-file").files?.[0],
        emotionFile: input("emotion-file").files?.[0],
      },
      (f) => {
        if (epoch === id) render(f);
      },
      (s) => {
        if (epoch === id) {
          if (s.startsWith("Speaker tracking only")) warning = s;
          status(s);
        }
      },
      (s) => {
        if (epoch === id) stop(s);
      },
    );
    current = session;
    await session.load();
    if (epoch !== id) return;
    phase = "live";
    status(
      warning ||
        (file
          ? "Replaying " + file.name
          : mode.value === "phone"
            ? "Audio stays on this phone."
            : "Streaming to " + input("origin").value),
    );
    render(blank());
    if (!file) {
      liveMic = true;
      expectAudio();
      await mic(true);
      return;
    }
    const pcm = await wavData(file);
    if (epoch !== id) return;
    let offset = 0;
    const started = performance.now();
    const tick = async () => {
      if (epoch !== id) return;
      if (offset >= pcm.size) {
        timer = setTimeout(() => {
          if (epoch === id) stop("Replay complete");
        }, 1200);
        return;
      }
      const chunk = new Uint8Array(
        await pcm.slice(offset, offset + 3200).arrayBuffer(),
      );
      if (epoch !== id) return;
      offset += chunk.length;
      session.push(chunk);
      if (epoch === id)
        timer = setTimeout(
          () =>
            void tick().catch((e) => {
              if (epoch === id) stop(e.message);
            }),
          Math.max(0, started + offset / 32 - performance.now()),
        );
    };
    await tick();
  } catch (e) {
    if (epoch === id) stop((e as Error).message);
  }
}
button.onclick = () => void start();
function selection() {
  el("connection").hidden = mode.value === "phone";
  el("source").textContent =
    mode.value === "phone"
      ? "On this phone"
      : mode.value === "hybrid"
        ? "Remote emotion inference"
        : "Remote inference";
}
mode.onchange = () => {
  selection();
  modelMessage = "";
  showSetup();
};
for (const kind of kinds) input(kind + "-file").onchange = showSetup;
window.addEventListener("pageshow", () => void refreshModels());
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) void refreshModels();
});
selection();
el("clear").onclick = () => {
  input("wav").value = "";
};
window.addEventListener("pagehide", () => {
  stop();
  lens?.close();
});
showSetup();
void refreshModels();
let attaching = false;
async function attach() {
  if (lens || attaching) return;
  attaching = true;
  try {
    const device = await waitForEvenAppBridge();
    const l = new Lens(device);
    await l.attach(
      (bytes) => {
        if (phase === "live" && liveMic) {
          expectAudio();
          current?.push(bytes);
        }
      },
      () => void start(),
      () => stop("Glasses disconnected or session ended"),
    );
    lens = l;
    if (phase === "idle") status("G2 ready");
    render(last);
  } catch {
    if (phase === "idle")
      status("Glasses unavailable. WAV replay is available in Settings.");
  } finally {
    attaching = false;
  }
}
window.addEventListener(
  "flutterInAppWebViewPlatformReady",
  () => void attach(),
);
if (
  (window as Window & { flutter_inappwebview?: { callHandler?: unknown } })
    .flutter_inappwebview?.callHandler
)
  void attach();
