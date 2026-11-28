# Resonance for Even G2

Resonance tags up to four voices per session and shows seven speech-expression scores on the glasses and phone. LS-EEND AMI and emotion2vec+ Base run in separate single-threaded WebAssembly workers in the Even Hub WebView. Single tap starts or pauses and double tap opens the system exit dialog. The phone offers an optional pitch-movement estimate. Both the server and a user account are optional.

## Run the app

Use Node 22.18 or newer and run these commands from the repository root.

```sh
npm ci
npm run dev
```

`npm run dev` starts Vite and opens Resonance in the Even G2 simulator. Press Ctrl+C in the terminal to close both. Tap **Download models** once. To try a recording without glasses, choose **Session settings → Replay a test recording**, select a 16 kHz mono PCM16 WAV, then **Start listening**. Replay uses the same inference workers as the microphone. Real microphone input comes from the G2 SDK.

```sh
npm test
npm run package
```

The installable output is `resonance.ehpk` (about 3.5 MB). It contains the UI and ONNX Runtime. In phone mode, **Download models** fetches 417.6 MB from the public GitHub LFS files in this repository. Release builds use the exact build commit. Developer builds use `master` by default and accept `VITE_MODEL_REF` to select a commit. During development Vite serves the local LFS checkout when available. Set `VITE_MODEL_REF` to exercise the GitHub download path in the simulator.

Each model becomes available for offline inference after its byte count and SHA-256 match the catalog and the WebView has saved it. A retry skips completed models. The app checks the cache on launch and requests persistent storage when the host supports it. Even Hub and the phone OS control retention. Clearing app data, eviction or an origin change can require another download. Test retention and screen-locked capture in an installed beta on the target phone. [Even storage guidance](https://github.com/even-realities/everything-evenhub/blob/main/plugins/everything-evenhub/skills/device-features/SKILL.md#local-storage) · [WebKit storage policy](https://webkit.org/blog/14403/updates-to-storage-policy/)

**Manual model setup.** Both ONNX files are tracked with Git LFS in `models/`. If your checkout contains pointer files, run `git lfs pull`. To set up a phone offline, transfer the files to it, select them under **Session settings → Model files**, and tap **Save models**. Live microphone samples, speaker state and scores stay in memory for the session. [Model credits and licenses](MODEL-NOTICES.md)

## Reading the display

S1, S2 and subsequent numbers are assigned in order of first activity. After about two seconds of contiguous, eligible solo speech the app scores the original 16 kHz window every 500 ms. LS-EEND adds about a second of lookahead, so the first result for a new speaker takes longer than the refresh interval. Each completed result is checked against the current turn before smoothing. Silence, overlap, a new speaker or a paused session clears the emotion bars. The lens abbreviates anger, disgust, fear, happiness, neutral, sadness and surprise. The bars are competing model scores. The hidden other and unknown classes keep their share of the distribution.

If the emotion model fails to load, speaker tagging can continue. A diarization backlog stops capture and the phone explains why. You can then explicitly choose a server mode. The app never changes audio destination automatically.

## Optional direct server

The same phone app supports two explicit alternatives. **Phone speakers · server emotions** keeps LS-EEND local. **Both models on my server** runs both natively. Both stream 16 kHz PCM once over an authenticated secure WebSocket to your server. A bounded RAM buffer aligns the 2-second emotion request with the committed speaker frames. The Node service handles TLS and allows one active meeting per process. No proxy or Nginx is required.

On a machine with Node 22.18+, extract the server release archive or use the repository.

```sh
npm ci --prefix server
node scripts/models.mjs
export TLS_CERT=/path/to/fullchain.pem TLS_KEY=/path/to/private-key.pem
export RESONANCE_KEY="$(openssl rand -hex 32)"
export ALLOWED_ORIGINS=https://your-frontend.example
node server/main.mjs
```

The service listens on port 8443 unless `PORT` is set. Use a certificate trusted by the phone. Set `ALLOWED_ORIGINS` to the exact Origin(s) sent by your installed frontend, comma-separated. The hosted origin and the server's own URL can differ. `GET /health` reports readiness after model loading. Configure the phone’s key and HTTPS origin in Session settings before selecting a remote mode. The app retains the key in page memory only. To allow that destination in an installed package, set the exact server origin when packing, for example `RESONANCE_SERVER_ORIGIN=https://resonance.example.org:8443 npm run package`. The release action accepts the same input.

## Verify inference and timing

```sh
npm ci --prefix server
npm test
node --test server/test.mjs
npm run models
node scripts/smoke-weights.mjs
node server/benchmark.mjs meeting.wav
```

The unit and native session tests use tiny deterministic ONNX fixtures. The smoke command separately loads the real pinned weights into native CPU and WebAssembly, exercises the LS-EEND recurrent steps and compares the nine emotion scores. The benchmark reports cold load, warm p50/p95 inference, unpaced real-time factor, CPU use and peak RSS. Use a physical four-core host or an actual four-core allocation to evaluate the CPU target. The benchmark accepts `EMOTION_MODEL=/path/to/full-classifier.onnx` to compare the compatible Large checkpoint. [Large utterance-classifier export](https://huggingface.co/Voldorn/emotion2vec-plus-large-onnx)

An optional second argument to `benchmark.mjs` is a JSON array of reference spans, for example `[{"start":0.2,"end":3.2,"speaker":1,"emotion":3}]`. Times are seconds, speaker IDs are reference session-arrival IDs, and emotion indices use the model card ordering. Provide separate spans for overlapping speakers and omit emotion where no human label exists. The output reports overlap-aware zero-collar DER over emitted frames with optimal speaker matching, frame errors with fixed arrival IDs, coverage, and per-class scores. The uncommitted tail after the final input frame is excluded and the emitted frame count is reported.

On target hardware, measure p95 time to the first stable speaker tag (target under 1.5 s), p95 emotion inference per half-second hop (under 200 ms), and sustained real-time factor (0.5 or lower). Check visible cues against held-out, annotated meetings. The proposed target is at least 95% correct speaker attribution among displayed cues while covering at least 70% of eligible solo speech. Report overlap mistakes separately.

Run `npm run test:simulator` to start the official Even G2 simulator against the built app. The test uses a generated WAV and small ONNX fixture graphs in an isolated simulator origin, triggers capture and pause through glasses taps, and verifies display framebuffer changes. Set `SIM_SCREENSHOTS` to save the three lens PNGs. It requires a graphical session and two free localhost ports.

With the LFS checkout and Playwright Chromium installed, `node tests/model-cache.mjs` exercises the download button against both production files. It interrupts one transfer, retries, restarts the browser with external requests blocked, and checks recovery after the cache is cleared.

For a real browser integration check, build the app, install a Playwright Chromium browser and run `node tests/browser.mjs`. It replays an explicit test WAV through the production build using fixture weights and checks both workers, the seven values, pause and local-only traffic. Use the phone footer for live p95 step times. A hardware acceptance run needs a 30-minute screen-locked beta meeting, returning speakers, interruptions, and overlapping talkers on target iOS and Android devices.

## Publish a version

Manually dispatch **Release Resonance** on the default branch. Select a SemVer bump and optionally the server origin for that build. The first version is v0.1.0. The job tests both runtimes, verifies real weights, exercises the built UI, stamps the app version, and publishes the package, portable server source bundle, model manifest, notices and checksums in one GitHub release. A rerun resumes its own draft.

Check **Upload to Even Hub** to also upload the released package as a private build. The checkbox defaults to off. The owner can install the build from **Me → Apps → Private builds** in the Even Realities app. If the upload fails, use **Re-run failed jobs** on the same workflow run to retry with the published package. [Even Hub build documentation](https://hub.evenrealities.com/docs/cli/builds)
