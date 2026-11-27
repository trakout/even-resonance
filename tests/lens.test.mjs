import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { Lens, lensText } from "../src/glasses/Lens.ts";
import { OsEventTypeList } from "@evenrealities/even_hub_sdk";
import { expected } from "./graphs.mjs";
test("lens shows seven relative bars, clears overlap and serializes the newest SDK update", async () => {
  let event,
    taps = 0,
    exit,
    release;
  const sent = [],
    unsubs = [];
  const bridge = {
    createStartUpPageContainer: async (m) => {
      assert.equal(m.textObject[0].isEventCapture, 1);
      return 0;
    },
    onEvenHubEvent: (fn) => {
      event = fn;
      return () => unsubs.push(1);
    },
    onDeviceStatusChanged: () => () => unsubs.push(2),
    shutDownPageContainer: async (n) => {
      exit = n;
      return true;
    },
    textContainerUpgrade: async (change) => {
      sent.push(change.content);
      if (!release) await new Promise((r) => (release = r));
      return true;
    },
  };
  const lens = new Lens(bridge);
  await lens.attach(
    () => {},
    () => taps++,
    () => {},
  );
  event({ textEvent: {} });
  event({ sysEvent: { eventType: OsEventTypeList.DOUBLE_CLICK_EVENT } });
  assert.equal(taps, 1);
  assert.equal(exit, 1);
  const signature = lensText({ speakers: [2], scores: expected }, "Listening");
  for (const label of ["Ang", "Dis", "Fear", "Joy", "Neu", "Sad", "Sur"])
    assert(signature.includes(label));
  lens.draw(signature);
  lens.draw("Intermediate");
  lens.draw("Paused");
  assert.deepEqual(sent, [signature]);
  release();
  await delay(200);
  assert.deepEqual(sent, [signature, "Paused"]);
  assert.equal(
    lensText({ speakers: [1, 2], scores: null }, "Listening"),
    "S1 + S2\nOverlapping voices",
  );
  lens.close();
  assert.deepEqual(unsubs, [1, 2]);
});
