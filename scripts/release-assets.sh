#!/usr/bin/env bash
set -euo pipefail
mkdir -p release
# The phone app downloads weights on demand. The optional server installer uses
# the same pinned manifest on every supported native ONNX Runtime platform.
tar -czf release/resonance-server.tar.gz README.md MODEL-NOTICES.md models.json caption-models.json package.json \
  server/package.json server/package-lock.json server/main.mjs server/session.mjs server/benchmark.mjs server/quality.mjs \
  src/audio/Audio.ts src/audio/Features.ts src/audio/Wav.ts \
  src/inference/Models.ts src/inference/Signature.ts scripts/models.mjs
cp resonance.ehpk models.json caption-models.json MODEL-NOTICES.md release/
(cd release && shasum -a 256 resonance.ehpk resonance-server.tar.gz models.json caption-models.json MODEL-NOTICES.md > SHA256SUMS)
