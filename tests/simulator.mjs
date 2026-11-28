// Official G2 simulator end-to-end test. Only this temporary localhost origin
// installs fixture weights and selects the generated WAV. Production is unchanged.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createRequire } from "node:module";
import { createReadStream } from "node:fs";
import { readFile, writeFile, mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join, extname, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fixtures } from "./graphs.mjs";

const maps = JSON.parse(await readFile("models.json", "utf8"));
const speechFile = process.env.CAPTION_TEST_WAV;
const captionMaps = speechFile ? JSON.parse(await readFile("caption-models.json", "utf8")) : {};
const graphs = fixtures(),
  dist = resolve("dist"),
  temp = await mkdtemp(join(tmpdir(), "resonance-sim-"));
const requireSim = createRequire(
  import.meta.resolve("@evenrealities/evenhub-simulator/package.json"),
);
const executable =
  process.platform === "win32" ? "evenhub-simulator.exe" : "evenhub-simulator";
const bin = requireSim.resolve(
  "@evenrealities/sim-" +
    process.platform +
    "-" +
    process.arch +
    "/bin/" +
    executable,
);
const html = await readFile(join(dist, "index.html"), "utf8");
const appPath = "/apps/resonance/";
const mime = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  // Leave .mjs and .wasm as generic bytes, as a minimal phone host may do.
};
const wave = Buffer.alloc(44 + 32000 * 20);
wave.write("RIFF");
wave.writeUInt32LE(wave.length - 8, 4);
wave.write("WAVEfmt ", 8);
wave.writeUInt32LE(16, 16);
wave.writeUInt16LE(1, 20);
wave.writeUInt16LE(1, 22);
wave.writeUInt32LE(16000, 24);
wave.writeUInt32LE(32000, 28);
wave.writeUInt16LE(2, 32);
wave.writeUInt16LE(16, 34);
wave.write("data", 36);
wave.writeUInt32LE(wave.length - 44, 40);
for (let i = 44; i < wave.length; i += 2)
  wave.writeInt16LE(Math.round(8500 * Math.sin(i * 0.05)), i);
const bootstrap = `
(async()=>{
try {
  const cache=await caches.open('resonance-models-v1');
  const maps=${JSON.stringify({ ...maps, ...captionMaps })};
  for(const [kind,a] of Object.entries(maps)){
    const response=await fetch('/fixture/'+kind);
    await cache.put('https://huggingface.co/'+a.repo+'/resolve/'+a.revision+'/'+a.path,response);
  }
  const wav=await (await fetch('/fixture/tone.wav')).blob();
  const dt=new DataTransfer();dt.items.add(new File([wav],'test.wav',{type:'audio/wav'}));
  document.querySelector('#wav').files=dt.files;
  window.dispatchEvent(new Event('pageshow'));
  let old='';
  const report=()=>{
    const state={badge:document.querySelector('#badge').textContent,speaker:document.querySelector('#speaker').textContent,
      ready:document.querySelector('#model-status').textContent.startsWith('Ready for offline'),
      captionsEnabled:document.querySelector('#captions-toggle').checked,caption:document.querySelector('#caption').textContent,
      captionStatus:document.querySelector('#caption-status').textContent,
      score:document.querySelector('.row:nth-child(4) .num')?.textContent,status:document.querySelector('#status').textContent};
    const json=JSON.stringify(state);if(old!==json){old=json;fetch('/observe',{method:'POST',body:json});}
  };
  new MutationObserver(report).observe(document.body,{subtree:true,childList:true,characterData:true});report();
}catch(e){fetch('/observe',{method:'POST',body:JSON.stringify({error:e.message})});}
})();`;
let observed = {},
  sim,
  childError;
const moduleRequests = [];
const server = createServer(async (req, res) => {
  try {
    const path = new URL(req.url, "http://localhost").pathname;
    if (path.endsWith(".mjs")) moduleRequests.push(path);
    if (path === "/observe" && req.method === "POST") {
      let body = "";
      for await (const chunk of req) body += chunk;
      observed = JSON.parse(body);
      res.end();
      return;
    }
    if (path === "/fixture/tone.wav") {
      res.end(speechFile ? await readFile(speechFile) : wave);
      return;
    }
    if (path.startsWith("/fixture/")) {
      const key = path.slice(9);
      if (Object.hasOwn(captionMaps, key)) {
        createReadStream(join("models", captionMaps[key].file))
          .on("error", () => res.destroy()).pipe(res);
        return;
      }
      const g = graphs[key];
      if (!g) throw Error();
      res.end(g);
      return;
    }
    if (path === "/fixture.js") {
      res.setHeader("Content-Type", "text/javascript");
      res.end(bootstrap);
      return;
    }
    if (!path.startsWith(appPath)) throw Error();
    const name = resolve(dist, path.slice(appPath.length) || "index.html");
    if (!name.startsWith(dist + sep)) throw Error();
    res.setHeader(
      "Content-Type",
      mime[extname(name)] || "application/octet-stream",
    );
    res.end(
      path === appPath
        ? html.replace(
            "</body>",
            '<script type="module" src="/fixture.js"></script></body>',
          )
        : await readFile(name),
    );
  } catch {
    res.writeHead(404);
    res.end();
  }
});
async function until(test, label) {
  for (let i = 0; i < 160; i++) {
    if (childError) throw childError;
    if (observed.error) throw Error(observed.error);
    if (observed.captionStatus?.startsWith("Captions unavailable")) throw Error(observed.captionStatus);
    assert.deepEqual(moduleRequests, [], "The WebView requested a separate .mjs loader");
    if (/no available backend/i.test(observed.status)) throw Error(observed.status);
    if (await test()) return;
    await delay(250);
  }
  throw Error(label + " timed out. " + JSON.stringify(observed));
}
const artifacts = process.env.SIM_SCREENSHOTS;
try {
  const listening = once(server, "listening");
  server.listen(0, "127.0.0.1");
  await listening;
  // Allocate a free second port for the simulator automation API.
  const probe = createServer(),
    ready = once(probe, "listening");
  probe.listen(0, "127.0.0.1");
  await ready;
  const port = probe.address().port;
  await new Promise((r) => probe.close(r));
  const api = "http://127.0.0.1:" + port + "/api/";
  sim = spawn(
    bin,
    [
      "--config",
      join(temp, "settings.json"),
      "--automation-port",
      String(port),
      "http://127.0.0.1:" + server.address().port + appPath,
    ],
    { stdio: ["ignore", "ignore", "inherit"] },
  );
  sim.on("error", (err) => (childError = err));
  sim.on("exit", (code) => (childError = Error("Simulator exited " + code)));
  await until(
    async () =>
      observed.status === "G2 ready" && observed.ready &&
      (await fetch(api + "ping")
        .then((r) => r.ok)
        .catch(() => false)),
    "Bridge startup",
  );
  const screenshot = async (label) => {
    const res = await fetch(api + "screenshot/glasses");
    assert(res.ok);
    const png = Buffer.from(await res.arrayBuffer());
    assert.equal(png.readUInt32BE(16), 576);
    assert.equal(png.readUInt32BE(20), 288);
    if (artifacts) {
      await mkdir(artifacts, { recursive: true });
      await writeFile(join(artifacts, label + ".png"), png);
    }
    return png;
  };
  const input = async (action) => {
    const r = await fetch(api + "input", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action }),
    });
    assert(r.ok);
  };
  if (speechFile) {
    await input("context_menu");
    await delay(350);
    await input("down");
    await input("down");
    await input("click");
    await until(() => observed.captionsEnabled && observed.ready, "Native captions toggle");
    assert.equal(observed.caption, "");
    await delay(1000); // let the OS finish dismissing the overlay before tapping
  }
  const idle = await screenshot("standby");
  await input("click");
  await until(
    () => observed.speaker === "S1" && observed.score === "50%" &&
      (!speechFile || observed.caption?.toLowerCase().includes(process.env.CAPTION_TEST_WORD || "notebook")),
    "Speaker and seven emotion bars",
  );
  await delay(350);
  const active = await screenshot("signature");
  assert(!idle.equals(active), "Lens did not update");
  await input("click");
  await until(
    () => observed.badge === "Standby" && observed.score === "—" && !observed.caption,
    "Pause",
  );
  await delay(350);
  const paused = await screenshot("paused");
  assert(!paused.equals(active), "Pause left stale bars on glasses");
  console.log(
    "Even G2 simulator rendered the signature and cleared it on a glasses tap.",
  );
} finally {
  sim?.kill();
  server.closeAllConnections();
  server.close();
  await rm(temp, { recursive: true, force: true });
}
