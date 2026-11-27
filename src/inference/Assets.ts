import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import models from "../../models.json";

export type Kind = keyof typeof models;
export const kinds: Kind[] = ["speaker", "emotion"];
export const names = { speaker: "LS-EEND AMI", emotion: "emotion2vec+ Base" };
export const modelSize = (kind: Kind) => models[kind].bytes;
const cacheName = "resonance-models-v1";

// Keep the original revision-specific keys so existing verified installations
// survive the move to GitHub as well as releases that reuse the same models.
function cacheKey(kind: Kind) {
  const a = models[kind];
  return `https://huggingface.co/${a.repo}/resolve/${a.revision}/${a.path}`;
}

export async function modelCache() {
  try {
    return await caches.open(cacheName);
  } catch {
    throw Error(
      "Model storage is unavailable in this WebView. Reopen the app or select local model files in Session settings.",
    );
  }
}

export async function installedModels(cache: Cache) {
  const keys = new Set((await cache.keys()).map((key) => key.url));
  return kinds.filter((kind) => keys.has(cacheKey(kind)));
}

async function download(kind: Kind) {
  const ref = import.meta.env.VITE_MODEL_REF || "master";
  const path = "models/" + models[kind].file;
  const source =
    "https://media.githubusercontent.com/media/trakout/even-resonance/";
  const init: RequestInit = { credentials: "omit", cache: "no-store" };
  // Vite serves the checked-out LFS files before the first public release.
  if (import.meta.env.DEV && !import.meta.env.VITE_MODEL_REF) {
    const local = await fetch(new URL("./" + path, document.baseURI), init);
    if (
      local.ok &&
      Number(local.headers.get("Content-Length")) === modelSize(kind)
    )
      return local;
    await local.body?.cancel();
  }
  try {
    return await fetch(source + encodeURIComponent(ref) + "/" + path, init);
  } catch {
    throw Error(
      "Could not reach GitHub. Check your connection and retry the download.",
    );
  }
}

export async function installModel(
  cache: Cache,
  kind: Kind,
  progress: (bytes: number) => void,
  file?: File,
) {
  const key = cacheKey(kind);
  if (await cache.match(key)) return;
  const spec = models[kind];
  const source = file ? new Response(file) : await download(kind);
  if (!source.ok || !source.body)
    throw Error(
      `Could not download ${names[kind]} from GitHub (HTTP ${source.status}). Retry when the model is available.`,
    );

  const hash = sha256.create();
  let received = 0;
  let invalid = "";
  const verified = source.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        received += chunk.byteLength;
        if (received > spec.bytes) {
          invalid = `Unexpected size for ${names[kind]}.`;
          throw Error(invalid);
        }
        hash.update(chunk);
        progress(received);
        controller.enqueue(chunk);
      },
      flush() {
        if (
          received !== spec.bytes ||
          bytesToHex(hash.digest()) !== spec.sha256
        ) {
          invalid = `The ${names[kind]} file failed verification. Try again with the pinned model.`;
          throw Error(invalid);
        }
      },
    }),
  );

  try {
    // Cache.put commits only after the entire verified stream closes successfully.
    await cache.put(
      key,
      new Response(verified, {
        headers: {
          "Content-Type": "application/octet-stream",
          "Content-Length": String(spec.bytes),
        },
      }),
    );
  } catch (error) {
    if (invalid) throw Error(invalid);
    if ((error as Error).name === "QuotaExceededError")
      throw Error(`Free up storage on this phone, then retry ${names[kind]}.`);
    throw Error(
      `Could not save ${names[kind]}. Check your connection and available storage, then retry.`,
    );
  }
}

// Inference is local-only. The file picker also works in hosts that disable Cache Storage.
export async function loadAsset(
  kind: Kind,
  progress: (s: string) => void,
  file?: File,
) {
  if (file) {
    progress("Checking " + names[kind]);
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (
      bytes.length !== modelSize(kind) ||
      bytesToHex(sha256(bytes)) !== models[kind].sha256
    )
      throw Error("Selected file does not match " + names[kind]);
    return bytes;
  }
  const response = await (await modelCache()).match(cacheKey(kind));
  if (!response)
    throw Error(
      "Open Resonance on the phone and download " + names[kind] + ".",
    );
  progress("Opening cached " + names[kind]);
  return new Uint8Array(await response.arrayBuffer());
}
