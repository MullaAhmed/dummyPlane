// The Chat view's send button says what the card's says (src/chat/ChatComposer.tsx).
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const edits: [string, string][] = JSON.parse(readFileSync("t3/manifest.json", "utf8")).patches["apps/web/src/components/chat/ComposerPrimaryActions.tsx"].edits;

it("is named Send", () => {
  expect(edits).toContainEqual([": gt`Submit message`;", ': "Send";']);
});
