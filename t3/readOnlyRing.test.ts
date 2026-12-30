// A chat's field going read-only leaves no ring round the whole foot of the Chat view.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const css = readFileSync("t3/framed.css", "utf8").replace(/\r\n/g, "\n");
const STRIP = "[data-chat-composer-overlay][data-workspace-keyboard-focus]:focus";

it("keeps the keyboard's ring round the field, not round the strip it stands in", () => {
  expect(css).toContain(`html[data-dp-framed] ${STRIP} {\n  outline: none;\n}`);
  expect(css).toContain(`html[data-dp-framed] ${STRIP} [data-slot="composer-host"] {\n  outline: 2px solid var(--dp-ring);\n}`);
});
