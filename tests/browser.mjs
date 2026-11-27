// Exercise the *built* app, both browser workers, verified cache hits and WAV
// input in real time. All test traffic is intercepted, including static assets.
import { chromium } from "playwright-core";
import { readFile } from "node:fs/promises";
import { resolve, extname } from "node:path";
import assert from "node:assert/strict";
import { fixtures, expected } from "./graphs.mjs";
const models = JSON.parse(await readFile("models.json", "utf8"));
const browser = await chromium.launch(
  process.env.BROWSER_BIN ? { executablePath: process.env.BROWSER_BIN } : {},
);
const base = "https://resonance.test/";
try {
  const context = await browser.newContext();
  const errors = [],
    outbound = [];
  const mime = {
    ".html": "text/html",
    ".js": "text/javascript",
    ".mjs": "text/javascript",
    ".wasm": "application/wasm",
    ".css": "text/css",
  };
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== new URL(base).origin) {
      outbound.push(url.origin);
      return route.abort();
    }
    const file = resolve(
      "dist",
      "." +
        decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname),
    );
    return route.fulfill({
      contentType: mime[extname(file)] || "application/octet-stream",
      body: await readFile(file),
    });
  });
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(base);
  await page.evaluate(() => {
    window.flutter_inappwebview = { callHandler: async () => 0 };
    window.dispatchEvent(new Event("flutterInAppWebViewPlatformReady"));
  });
  await page.getByText("G2 ready", { exact: true }).waitFor();
  // Exercise the same inbound hook used by the host, including SDK diagnostics.
  const bridgeLogs = [];
  const recordLog = (message) => bridgeLogs.push(message.type());
  page.on("console", recordLog);
  const delivered = await page.evaluate(() => {
    const frames = [];
    const unsubscribe = window.EvenAppBridge.onEvenHubEvent((event) => {
      frames.push(Array.from(event.audioEvent.audioPcm));
    });
    for (const audioPcm of [[23, 42, 91, 188], "FypbvA=="]) {
      window._listenEvenAppMessage({
        method: "evenHubEvent",
        data: { type: "audioEvent", jsonData: { audioPcm } },
      });
    }
    unsubscribe();
    return frames;
  });
  page.off("console", recordLog);
  assert.deepEqual(delivered, [[23, 42, 91, 188], [23, 42, 91, 188]]);
  assert.deepEqual(bridgeLogs, [], "The SDK logged while delivering microphone input");
  const graphs = fixtures();
  for (const kind of ["speaker", "emotion"]) {
    const a = models[kind];
    await page.evaluate(
      async ({ url, bytes }) => {
        const cache = await caches.open("resonance-models-v1");
        await cache.put(url, new Response(Uint8Array.from(bytes)));
      },
      {
        url:
          "https://huggingface.co/" +
          a.repo +
          "/resolve/" +
          a.revision +
          "/" +
          a.path,
        bytes: [...graphs[kind]],
      },
    );
  }
  await page.reload();
  const pcm = Buffer.alloc(44 + 10 * 32000);
  pcm.write("RIFF");
  pcm.writeUInt32LE(pcm.length - 8, 4);
  pcm.write("WAVEfmt ", 8);
  pcm.writeUInt32LE(16, 16);
  pcm.writeUInt16LE(1, 20);
  pcm.writeUInt16LE(1, 22);
  pcm.writeUInt32LE(16000, 24);
  pcm.writeUInt32LE(32000, 28);
  pcm.writeUInt16LE(2, 32);
  pcm.writeUInt16LE(16, 34);
  pcm.write("data", 36);
  pcm.writeUInt32LE(pcm.length - 44, 40);
  for (let i = 44; i < pcm.length; i += 2)
    pcm.writeInt16LE(Math.round(8000 * Math.sin(i * 0.05)), i);
  await page.locator("#settings > summary").click();
  await page
    .locator("#wav")
    .setInputFiles({ name: "tone.wav", mimeType: "audio/wav", buffer: pcm });
  await page.locator("#start").click();
  await page.waitForFunction(
    () =>
      document.querySelector(".row:nth-child(4) .num").textContent === "50%",
    {},
    { timeout: 30000 },
  );
  assert.equal(await page.locator("#speaker").textContent(), "S1");
  assert.equal(
    await page.locator(".row:nth-child(1) .num").textContent(),
    Math.round(expected[0] * 100) + "%",
  );
  await page.locator("#start").click();
  assert.equal(await page.locator("#speaker").textContent(), "Listening off");
  assert.equal(await page.locator(".num").first().textContent(), "—");
  assert.deepEqual(errors, []);
  assert.deepEqual(outbound, []);
  console.log(
    "Built app exercised both WebAssembly workers, real-time WAV replay, local-only traffic, and pause.",
  );
} finally {
  await browser.close();
}
