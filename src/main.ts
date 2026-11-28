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
  allKinds,
  captionKinds,
  cachedAsset,
  modelFilename,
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
const captionsToggle = input("captions-toggle");
const selectedFiles: Partial<Record<Kind, File>> = {};
let captionText = "",
  captionStatus = "",
  captionRevision = 0;
let bridge: Awaited<ReturnType<typeof waitForEvenAppBridge>> | undefined;
let preferenceWrite = Promise.resolve();
const captionKey = "resonance.captions.enabled";
try {
  captionsToggle.checked = localStorage.getItem(captionKey) === "true";
} catch {}
let installed: Kind[] = [],
  checked = false,
  installing = false;
let modelMessage = "",
  refreshId = 0;
const modelFile = (kind: Kind) => selectedFiles[kind];
function baseModels(): Kind[] {
  return mode.value === "phone"
    ? [...kinds]
    : mode.value === "hybrid"
      ? ["speaker"]
      : [];
}
const missingModels = () =>
  [...baseModels(), ...(captionsToggle.checked ? captionKinds : [])].filter(
    (kind) => !installed.includes(kind),
  );
const available = (kind: Kind) => installed.includes(kind) || !!modelFile(kind);
const needsSetup = () => baseModels().some((kind) => !available(kind));
const mb = (bytes: number) => Math.ceil(bytes / 1e6);

function showSetup() {
  const missing = missingModels();
  el("model-setup").hidden = mode.value === "server" && !captionsToggle.checked;
  el("prepare-copies").hidden = !installed.length;
  downloadButton.hidden = !checked || !missing.length;
  downloadButton.textContent = installing ? "Saving…" : "Download models";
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

async function saveModels(localOnly: boolean) {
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
    const targets = localOnly
      ? allKinds.filter((kind) => modelFile(kind) && !installed.includes(kind))
      : missingModels();
    for (const kind of targets) {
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
      try {
        await installModel(cache, kind, progress, modelFile(kind));
      } catch (error) {
        if (
          /failed verification|unexpected size/i.test((error as Error).message)
        )
          delete selectedFiles[kind];
        throw error;
      }
      installed.push(kind);
      delete selectedFiles[kind];
    }
    installed = await installedModels(cache);
    modelMessage = "";
  } catch (error) {
    modelMessage = (error as Error).message;
  } finally {
    installing = false;
    showSetup();
  }
}
downloadButton.onclick = () => void saveModels(false);
input("restore-files").onchange = async (event) => {
  const picker = event.currentTarget as HTMLInputElement;
  const picked = Array.from(picker.files || []);
  picker.value = "";
  const matches: Partial<Record<Kind, File>> = {};
  for (const file of picked) {
    // Size also identifies copies renamed by the phone. Installation verifies the digest.
    const kind =
      allKinds.find((k) => file.size === modelSize(k)) ??
      allKinds.find((k) => file.name === modelFilename(k));
    if (!kind) {
      modelMessage = "Unrecognized model file: " + file.name;
      showSetup();
      return;
    }
    if (!installed.includes(kind)) matches[kind] = file;
  }
  Object.assign(selectedFiles, matches);
  if (picked.length) await saveModels(true);
};

const backupLinks = el("file-copies");
const backupButton = el<HTMLButtonElement>("prepare-copies");
let backupGeneration = 0;
function clearCopies() {
  ++backupGeneration;
  backupLinks.querySelectorAll("a").forEach((a) => URL.revokeObjectURL(a.href));
  backupLinks.replaceChildren();
  backupButton.disabled = false;
}
backupButton.onclick = async () => {
  clearCopies();
  const id = backupGeneration;
  backupButton.disabled = true;
  backupLinks.textContent = "Preparing local files…";
  try {
    for (const kind of installed) {
      const blob = await (await cachedAsset(kind)).blob();
      if (id !== backupGeneration) return;
      if (!backupLinks.children.length) backupLinks.replaceChildren();
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = modelFilename(kind);
      link.textContent = "Save " + names[kind];
      backupLinks.append(link);
    }
  } catch {
    if (id === backupGeneration) {
      clearCopies();
      backupLinks.textContent = "Could not open the cached files. Try again.";
    }
  }
};
el<HTMLDetailsElement>("model-files").ontoggle = (e) => {
  if (!(e.currentTarget as HTMLDetailsElement).open) clearCopies();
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
function syncCaptions() {
  captionText = "";
  captionStatus = "";
  const enabled = captionsToggle.checked;
  const ready = captionKinds.every(available);
  if (enabled)
    captionStatus = !ready
      ? phase === "idle"
        ? "Download or restore the caption files."
        : "Pause and set up captions on the phone."
      : phase === "live"
        ? "Loading captions…"
        : "";
  current?.setCaptions(
    enabled && ready && phase === "live" ? selectedFiles : null,
    (text) => {
      captionText = text;
      captionStatus = "";
      render(last);
    },
    (message) => {
      captionStatus = message;
      render(last);
    },
  );
  render(last);
}
function setCaptionPreference(enabled: boolean) {
  captionRevision++;
  captionsToggle.checked = enabled;
  try {
    localStorage.setItem(captionKey, String(enabled));
  } catch {}
  if (bridge)
    preferenceWrite = preferenceWrite
      .then(async () => {
        await bridge!.setLocalStorage(captionKey, String(enabled));
      })
      .catch(() => {});
  syncCaptions();
  showSetup();
}
captionsToggle.onchange = () => setCaptionPreference(captionsToggle.checked);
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
  captionsToggle.disabled = installing;
  el("caption").hidden = !captionsToggle.checked || !captionText;
  el("caption").textContent = captionText;
  const guidance =
    phase === "idle"
      ? checked && !captionKinds.every(available)
        ? "Download or restore the caption files."
        : ""
      : captionStatus;
  el("caption-status").hidden = !captionsToggle.checked || !guidance;
  el("caption-status").textContent = guidance;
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
    live && captionsToggle.checked ? captionText : "",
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
  captionText = "";
  captionStatus = "";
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
        speakerFile: modelFile("speaker"),
        emotionFile: modelFile("emotion"),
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
    syncCaptions();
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
        await session.finishCaptions();
        if (epoch !== id) return;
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
window.addEventListener("pageshow", () => void refreshModels());
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) void refreshModels();
});
selection();
el("clear").onclick = () => {
  input("wav").value = "";
};
window.addEventListener("pagehide", () => {
  clearCopies();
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
    bridge = device;
    const revision = captionRevision;
    if (revision > 0) {
      preferenceWrite = device
        .setLocalStorage(captionKey, String(captionsToggle.checked))
        .then(() => {})
        .catch(() => {});
    } else
      void device
        .getLocalStorage(captionKey)
        .then((value) => {
          if (
            revision !== captionRevision ||
            (value !== "true" && value !== "false")
          )
            return;
          if (captionsToggle.checked !== (value === "true")) {
            captionsToggle.checked = value === "true";
            syncCaptions();
            showSetup();
          }
        })
        .catch(() => {});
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
      () => {
        if (!installing) setCaptionPreference(!captionsToggle.checked);
      },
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
