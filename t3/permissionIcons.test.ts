// Every permission mode of the Chat view wears the shield, as on the card (src/chat/ModeChoice.tsx).
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const slot = readFileSync("src/t3-overrides/apps/web/src/components/chat/ChatBannerLane.tsx", "utf8");
const edits: [string, string][] = JSON.parse(readFileSync("t3/manifest.json", "utf8")).patches["apps/web/src/components/chat/runtimeModeConfig.ts"].edits;

it("gives the modes of a chat with a card the card's one shield", () => {
  expect(readFileSync("src/chat/ModeChoice.tsx", "utf8")).toContain("{foot && <ShieldCheck aria-hidden />}");
  expect(slot).toContain("const MODE_ICON = ShieldCheckIcon;");
  expect(slot).toContain("icon: MODE_ICON, nowIcon: MODE_ICON");
  expect(slot).not.toMatch(/PenLineIcon|NotebookPenIcon/);
});

it("gives it to the page's own Ask first and Edit files too", () => {
  expect(edits.map(([find]) => find).join("")).toContain("icon: LockIcon,");
  expect(edits.map(([find]) => find).join("")).toContain("icon: PenLineIcon,");
  expect(edits.map(([, put]) => put).join("")).not.toMatch(/icon: (PenLine|Lock)Icon/);
});
