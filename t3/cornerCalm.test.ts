// The Chat view's top right corner: the details card is shut until its button is pressed (rightPanelStore.ts patch), and
// one "…" holds what stood there in words (PanelLayoutControls.tsx patch).
import { existsSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { applyEdits } from "./edits.mjs";

const { patches } = JSON.parse(readFileSync("t3/manifest.json", "utf8")) as { patches: Record<string, { edits: [string, string][] }> };
const STORE = "apps/web/src/rightPanelStore.ts";

it.skipIf(!existsSync(`vendor/t3code/${STORE}`))("keeps the card shut until it is asked for, and keeps an opened one open", () => {
  const made = applyEdits(readFileSync(`vendor/t3code/${STORE}`, "utf8").replace(/\r\n/g, "\n"), patches[STORE]!.edits);
  expect(made.ok).toBe(true);
  const code = made.code!;
  expect(code).toMatch(/DEFAULT_THREAD_PANEL_VISIBILITY[^}]*inlineOpen: false,/);
  // What equals the default is not stored: a shut one.
  expect(code).toContain("if (!next.inlineOpen && !next.popoverOpen) {");
  expect(code).toContain("value.inlineOpen === true");
  expect(code).toContain("visibility.inlineOpen ? [[threadKey, { inlineOpen: true, popoverOpen: false }]] : []");
});

it("holds the header's words behind one button", () => {
  const put = patches["apps/web/src/components/chat/PanelLayoutControls.tsx"]!.edits.map(([, to]) => to).join("\n");
  expect(put).toContain("data-dp-around-more");
  expect(put).not.toContain("dp-around-word");
});

it("parts nothing with a hairline: the one button stands with the panel's own", () => {
  const rule = /\n\.dp-around \{([^}]*)\}/.exec(readFileSync("t3/cohesive.css", "utf8").replace(/\r\n/g, "\n"))![1]!;
  expect(rule).not.toContain("border");
});
