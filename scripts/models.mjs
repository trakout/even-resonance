import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { readFile, writeFile, mkdir, rename, rm, stat } from "node:fs/promises";
import { resolve, join, dirname } from "node:path";
import { pipeline } from "node:stream/promises";
import { Writable } from "node:stream";
import { randomUUID } from "node:crypto";
const catalogPath = new URL(process.argv.includes("--captions")
  ? "../caption-models.json" : "../models.json", import.meta.url);
const models = JSON.parse(await readFile(catalogPath));
const dir = resolve(process.env.MODEL_DIR || "models");
async function digest(path) {
  const h = createHash("sha256");
  await pipeline(
    createReadStream(path),
    new Writable({
      write(chunk, _encoding, done) {
        h.update(chunk);
        done();
      },
    }),
  );
  return h.digest("hex");
}
async function get(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(600000) });
  if (!res.ok) throw Error(res.status + " " + url);
  return res;
}
async function install() {
  await mkdir(dir, { recursive: true });
  for (const spec of Object.values(models)) {
    if (!spec.sha256) {
      const parent = dirname(spec.path);
      const tree = await (
        await get(
          "https://huggingface.co/api/models/" +
            spec.repo +
            "/tree/" +
            spec.revision +
            "/" +
            parent,
        )
      ).json();
      spec.sha256 = tree.find((x) => x.path === spec.path)?.lfs?.oid;
      if (!/^[a-f0-9]{64}$/.test(spec.sha256 || ""))
        throw Error("Missing model SHA-256 for " + spec.file);
    }
    const path = join(dir, spec.file);
    if (
      (await stat(path).catch(() => null)) &&
      (await digest(path)) === spec.sha256
    )
      continue;
    console.log("Fetching " + spec.file);
    const tmp = path + "." + randomUUID() + ".part";
    try {
      const response = await get(
        "https://huggingface.co/" +
          spec.repo +
          "/resolve/" +
          spec.revision +
          "/" +
          spec.path,
      );
      await pipeline(response.body, createWriteStream(tmp, { flags: "wx" }));
      if ((await digest(tmp)) !== spec.sha256)
        throw Error("Fingerprint mismatch: " + spec.file);
      await rename(tmp, path);
    } finally {
      await rm(tmp, { force: true });
    }
  }
  if (process.argv.includes("--pin"))
    await writeFile(catalogPath, JSON.stringify(models, null, 2) + "\n");
  console.log("Verified " + Object.keys(models).length + " model files in " + dir);
}
install().catch((e) => {
  console.error("Model preparation failed:", e.cause?.message || e.message);
  process.exitCode = 1;
});
