// The page's notices stand at the bottom right, in the window and in a paired browser: the rule that places them and the
// script that says where they move go together. Held to the top and the foot, the empty box swallowed every press.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const css = readFileSync("t3/framed.css", "utf8").replace(/\r\n/g, "\n").replace(/\/\*[\s\S]*?\*\//g, "");
const put = JSON.parse(readFileSync("t3/manifest.json", "utf8")).patches["apps/web/src/components/ui/toast.tsx"].edits.map(([, to]: [string, string]) => to).join("\n");

it("places the notices' box by one end alone, so that empty it is 0 px high", () => {
  const rule = /html\[data-dp-framed\] \[data-slot="toast-viewport"\] \{([^}]*)\}/.exec(css)![1]!;
  expect(rule).toMatch(/top: auto;/);
  expect(rule).toMatch(/bottom: 4\.5rem;/);
  expect(rule).not.toMatch(/height:/);
});

it("says bottom right on every page of ours, as the rule places them", () => {
  expect(put).toContain('(globalThis as { __dpBridge?: unknown }).__dpBridge ? "bottom-right" : "top-right"');
  expect(put).not.toContain("inWindow");
});
