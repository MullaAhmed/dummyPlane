// The Chat view's message field is sized as the card's (src/chat/ChatComposer.tsx).
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const css = readFileSync("t3/framed.css", "utf8").replace(/\r\n/g, "\n");
const block = /@media \(pointer: fine\) \{\n  html\[data-dp-framed\] \[data-slot="composer-shell"\] \{[\s\S]*?\n\}/.exec(css)?.[0] ?? "";

it("has the card's corners, 24 px buttons with 12 px words and a 28 px Send, but under a finger", () => {
  expect(block).toContain("--radius-2xl: 0.75rem;");
  expect(block).toContain("height: 1.5rem;\n    min-height: 1.5rem;\n    font-size: 0.75rem;");
  expect(block).toContain('button[type="submit"] {\n    width: 1.75rem;\n    height: 1.75rem;');
});
