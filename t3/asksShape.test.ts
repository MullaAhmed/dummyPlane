// What a chat asks stands in the Chat view as on its card: at the field's width, with no box of its own.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const css = readFileSync("t3/framed.css", "utf8").replace(/\r\n/g, "\n");
const ASKS = '[data-slot="composer-banner-attachment"]:has([data-dp-blocked], [data-pending-user-input-toggle])';

it("gives a question and a Blocked notice the field's width and no edge", () => {
  expect(css).toContain(`html[data-dp-framed] ${ASKS} {\n  --chat-composer-drawer-inset: 0px;\n}`);
  expect(css).toContain(`html[data-dp-framed] ${ASKS} [data-composer-banner-surface]::before {\n  border-color: transparent;\n  box-shadow: none;\n}`);
});

it("finds them by marks the page and its slot draw", () => {
  expect(readFileSync("src/t3-overrides/apps/web/src/components/chat/ChatBannerLane.tsx", "utf8")).toContain('data-dp-blocked=""');
});
