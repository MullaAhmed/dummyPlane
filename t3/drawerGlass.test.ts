// A phone's list drawer and side panel stand on the app's one glass, and the chat under them does not read through.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const css = readFileSync("t3/framed.css", "utf8").replace(/\r\n/g, "\n").replace(/\/\*[\s\S]*?\*\//g, "");

it("gives both drawers a pane's tint over its blur", () => {
  const rule = /\nhtml\[data-dp-framed\] :is\(\[data-slot="sidebar"\]\[data-mobile="true"\], \[data-slot="sheet-popup"\]\) \{([^}]*)\}/.exec(css)?.[1] ?? "";
  expect(rule).toContain("background: var(--dp-pane);");
  expect(rule).toContain("backdrop-filter: var(--dp-over-blur);");
});

it("leaves the side panel no ground of its own inside its sheet", () => {
  expect(css).toContain('html[data-dp-framed] [data-slot="sheet-popup"] .bg-background.self-stretch {\n  background: transparent;\n}');
});
