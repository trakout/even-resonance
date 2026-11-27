import { readFile, writeFile, mkdtemp, rm } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
const manifest = JSON.parse(await readFile("app.json", "utf8"));
if (process.env.RELEASE_VERSION) manifest.version = process.env.RELEASE_VERSION;
if (process.env.RESONANCE_SERVER_ORIGIN) {
  const url = new URL(process.env.RESONANCE_SERVER_ORIGIN);
  if (
    url.protocol !== "https:" ||
    url.origin !== process.env.RESONANCE_SERVER_ORIGIN
  )
    throw Error("Use an exact HTTPS origin");
  manifest.permissions
    .find((p) => p.name === "network")
    .whitelist.push(url.origin);
}
const dir = await mkdtemp(join(tmpdir(), "resonance-pack-"));
try {
  await writeFile(join(dir, "app.json"), JSON.stringify(manifest));
  const cli = resolve("node_modules/@evenrealities/evenhub-cli/main.js");
  const result = spawnSync(
    process.execPath,
    [
      cli,
      "pack",
      join(dir, "app.json"),
      resolve("dist"),
      "--sdk-ver",
      "0.0.14",
      "-o",
      resolve("resonance.ehpk"),
    ],
    { stdio: "inherit" },
  );
  if (result.status !== 0) process.exitCode = result.status || 1;
} finally {
  await rm(dir, { recursive: true, force: true });
}
