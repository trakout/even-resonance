import {
  CreateStartUpPageContainer,
  TextContainerProperty,
  TextContainerUpgrade,
  MenuContainerProperty,
  MenuItemProperty,
  OsEventTypeList,
  DeviceConnectType,
  AudioInputSource,
  type EvenAppBridge,
} from "@evenrealities/even_hub_sdk";
import { scoreIndices } from "../inference/Signature.ts";
import type { Frame } from "../inference/Session.ts";

export function lensText(frame: Frame, state: string) {
  const speakers = frame.speakers.map((s) => "S" + s).join(" + ");
  if (!speakers) return "Resonance\n" + state;
  if (!frame.scores)
    return (
      speakers +
      "\n" +
      (frame.speakers.length > 1 ? "Overlapping voices" : "Listening")
    );
  // Use four short rows and basic glyphs supported by the lens font.
  const short = ["Ang", "Dis", "Fear", "Joy", "Neu", "Sad", "Sur"];
  const bars = scoreIndices.map(
    (at, i) =>
      short[i] +
      " " +
      "|".repeat(Math.round(frame.scores![at] * 8)).padEnd(8, "."),
  );
  return [
    speakers,
    bars.slice(0, 2).join("   "),
    bars.slice(2, 4).join("   "),
    bars.slice(4, 6).join("   "),
    bars[6],
  ].join("\n");
}
export class Lens {
  private bridge: EvenAppBridge;
  private latest = "";
  private sent = "";
  private caption = "";
  private sentCaption = "";
  private sending = false;
  private disposed = false;
  private unsub: (() => void)[] = [];
  private retry: ReturnType<typeof setTimeout> | undefined;
  constructor(bridge: EvenAppBridge) {
    this.bridge = bridge;
  }
  async attach(
    audio: (b: Uint8Array) => void,
    tap: () => void,
    stop: () => void,
    toggleCaptions: () => void,
  ) {
    const result = await this.bridge.createStartUpPageContainer(
      new CreateStartUpPageContainer({
        containerTotalNum: 2,
        menuObject: new MenuContainerProperty({
          menuItems: [
            new MenuItemProperty({ itemID: 1, itemName: "Toggle captions" }),
          ],
        }),
        textObject: [
          new TextContainerProperty({
            containerID: 1,
            containerName: "signature",
            xPosition: 8,
            yPosition: 4,
            width: 560,
            height: 166,
            isEventCapture: 1,
            content: "Resonance\nTap to start",
          }),
          new TextContainerProperty({
            containerID: 2,
            containerName: "captions",
            xPosition: 280,
            yPosition: 174,
            width: 288,
            height: 108,
            isEventCapture: 0,
            content: " ",
          }),
        ],
      }),
    );
    if (result !== 0) throw Error("Could not open the G2 display");
    this.unsub.push(
      this.bridge.onEvenHubEvent((e) => {
        if (e.menuItemClickEvent) {
          if (e.menuItemClickEvent.itemID === 1) toggleCaptions();
          return;
        }
        if (e.audioEvent) {
          audio(e.audioEvent.audioPcm);
          return;
        }
        const input = e.textEvent ?? e.sysEvent;
        if (!input) return;
        switch (input.eventType ?? OsEventTypeList.CLICK_EVENT) {
          case OsEventTypeList.CLICK_EVENT:
            tap();
            break;
          case OsEventTypeList.DOUBLE_CLICK_EVENT:
            void this.bridge.shutDownPageContainer(1).catch(() => {});
            break;
          case OsEventTypeList.SYSTEM_EXIT_EVENT:
          case OsEventTypeList.ABNORMAL_EXIT_EVENT:
            stop();
            break;
        }
      }),
      this.bridge.onDeviceStatusChanged((s) => {
        if (
          s.connectType === DeviceConnectType.Disconnected ||
          s.connectType === DeviceConnectType.ConnectionFailed
        )
          stop();
      }),
    );
  }
  mic(on: boolean) {
    return this.bridge.audioControl(on, AudioInputSource.Glasses);
  }
  draw(value: string, caption = "") {
    this.latest = value;
    this.caption = caption;
    if (
      !this.sending &&
      !this.retry &&
      !this.disposed &&
      (this.latest !== this.sent || this.caption !== this.sentCaption)
    )
      void this.flush();
  }
  private async flush() {
    this.sending = true;
    const next = this.latest;
    try {
      if (
        next !== this.sent &&
        (await this.bridge.textContainerUpgrade(
          new TextContainerUpgrade({
            containerID: 1,
            containerName: "signature",
            content: next,
          }),
        ))
      )
        this.sent = next;
      const caption = this.caption;
      if (!this.disposed && caption !== this.sentCaption) {
        const sent = await this.bridge.textContainerUpgrade(
          new TextContainerUpgrade({
            containerID: 2,
            containerName: "captions",
            content: caption || " ",
          }),
        );
        if (sent) this.sentCaption = caption;
      }
    } catch {
      /* Retry the newest frame after a temporary bridge failure. */
    } finally {
      this.sending = false;
      if (
        !this.disposed &&
        (this.latest !== this.sent || this.caption !== this.sentCaption)
      )
        this.retry = setTimeout(() => {
          this.retry = undefined;
          this.draw(this.latest, this.caption);
        }, 150);
    }
  }
  close() {
    this.disposed = true;
    clearTimeout(this.retry);
    for (const fn of this.unsub) fn();
  }
}
