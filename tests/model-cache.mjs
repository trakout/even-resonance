// Exercise the shipped installer with the real LFS objects even before a release
// is published. GitHub media requests are redirected to a local streaming mirror.
import assert from "node:assert/strict";
import { createReadStream } from "node:fs";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { preview } from "vite";
import { chromium } from "playwright-core";

const models = JSON.parse(await readFile("models.json", "utf8"));
const files = Object.values(models).map((m) => m.file);
assert.equal(
  (await readdir("dist", { recursive: true })).some((path) =>
    path.endsWith(".onnx"),
  ),
  false,
);
const requests = [];
let corrupt = true;
const app = await preview({
  preview: { host: "127.0.0.1", port: 0 },
  plugins: [
    {
      name: "test-lfs-mirror",
      configurePreviewServer(server) {
        server.middlewares.use("/mirror", (req, res) => {
          const file = req.url.slice(1);
          if (!files.includes(file)) return res.writeHead(404).end();
          res.setHeader("Access-Control-Allow-Origin", "*");
          if (file === models.emotion.file && corrupt) {
            corrupt = false;
            return res.end("truncated transfer");
          }
          createReadStream(join("models", file))
            .on("error", () => res.destroy())
            .pipe(res);
        });
      },
    },
  ],
});
const origin = app.resolvedUrls.local[0];
const profile = await mkdtemp(join(tmpdir(), "resonance-cache-"));
const phoneFiles = await mkdtemp(join(tmpdir(), "resonance-files-"));
const launch = () =>
  chromium.launchPersistentContext(profile, {
    executablePath: process.env.BROWSER_BIN || undefined,
  });
let context;
try {
  context = await launch();
  await context.route("https://media.githubusercontent.com/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    assert.match(path, /^\/media\/trakout\/even-resonance\/[^/]+\/models\//);
    const file = path.split("/").pop();
    requests.push(file);
    return route.fulfill({
      status: 307,
      headers: {
        location: origin + "mirror/" + file,
        "access-control-allow-origin": "*",
      },
    });
  });
  let page = await context.newPage();
  await page.goto(origin);
  const download = page.getByRole("button", { name: "Download models" });
  await download.waitFor();
  assert.equal(await page.locator("#start").isDisabled(), true);
  assert.deepEqual(requests, []);
  await download.click();
  await page.getByText(/failed verification/).waitFor();
  await download.click();
  const ready = "Ready for offline use on this phone.";
  await page.getByText(ready).waitFor({ timeout: 90000 });
  assert.deepEqual(requests, [
    models.speaker.file,
    models.emotion.file,
    models.emotion.file,
  ]);
  await context.close();

  context = await launch();
  const outbound = [];
  await context.route("**/*", (route) => {
    if (route.request().url().startsWith(origin)) return route.continue();
    outbound.push(route.request().url());
    return route.abort();
  });
  page = await context.newPage();
  await page.goto(origin);
  await page.getByText(ready).waitFor();
  assert.equal(await page.locator("#start").isEnabled(), true);
  await page.locator("#settings > summary").click();
  await page.locator("#model-files > summary").click();
  await page.locator("#prepare-copies").click();
  for (const file of files) {
    const saved = page.waitForEvent("download");
    await page.locator('#file-copies a[download="' + file + '"]').click();
    await (await saved).saveAs(join(phoneFiles, file));
  }
  await page.evaluate(() => caches.delete("resonance-models-v1"));
  await page.reload();
  await page.getByRole("button", { name: "Download models" }).waitFor();
  assert.equal(await page.locator("#start").isDisabled(), true);
  await page.locator("#restore-files").setInputFiles(files.map((f) => join(phoneFiles, f)));
  await page.getByText(ready).waitFor({ timeout: 90000 });
  assert.equal(await page.locator("#start").isEnabled(), true);
  assert.deepEqual(outbound, []);
  console.log(
    "Verified installation, checksum retry, offline cold start and restoring both exported phone files without network access.",
  );
} finally {
  await context?.close();
  await app.close();
  await rm(profile, { recursive: true, force: true });
  await rm(phoneFiles, { recursive: true, force: true });
}
