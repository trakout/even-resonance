import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { Lens, lensText } from "../src/glasses/Lens.ts";
import { OsEventTypeList } from "@evenrealities/even_hub_sdk";
import { expected } from "./graphs.mjs";
test("lens shows seven relative bars, clears overlap and serializes the newest SDK update", async () => {
  let event,
    taps = 0,
    toggles = 0,
    exit,
    release;
  const sent = [],
    unsubs = [];
  const bridge = {
    createStartUpPageContainer: async (m) => {
      assert.equal(m.textObject[0].isEventCapture, 1);
      assert.equal(m.menuObject.menuItems[0].itemName, "Toggle captions");
      const [emotions, captions] = m.textObject;
      assert.equal(captions.containerName, "captions");
      assert.equal(captions.textColor, emotions.textColor);
      assert.equal(captions.content.trim(), "");
      assert(emotions.yPosition + emotions.height <= captions.yPosition);
      assert(captions.xPosition + captions.width >= 568);
      assert(captions.yPosition + captions.height >= 280);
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
    () => toggles++,
  );
  event({ menuItemClickEvent: { itemID: 1 } });
  assert.equal(toggles, 1);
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

test("native captions update and clear without redrawing the speaker", async () => {
  const changes = [];
  const bridge = {
    textContainerUpgrade: async ({ containerName, content }) => {
      changes.push([containerName, content]);
      return true;
    },
  };
  const lens = new Lens(bridge);
  lens.draw("S1");
  await delay(0);
  lens.draw("S1", "Please bring the notebook.");
  await delay(0);
  lens.draw("S1", "");
  await delay(0);
  assert.deepEqual(changes, [
    ["signature", "S1"],
    ["captions", "Please bring the notebook."],
    ["captions", " "],
  ]);
  lens.close();
});
