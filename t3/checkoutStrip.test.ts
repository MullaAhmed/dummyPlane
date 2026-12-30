// The row under a new chat's field stands on the page's own glass, with no slab of its own.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const css = readFileSync("t3/framed.css", "utf8").replace(/\r\n/g, "\n").replace(/\/\*[\s\S]*?\*\//g, "");
const rule = (selector: string) => new RegExp(`\\n${selector.replace(/[[\]().*"=\\]/g, "\\$&")} \\{([^}]*)\\}`).exec(css)?.[1] ?? "";
const NEW_CHAT = 'html[data-dp-framed] [data-chat-composer-overlay].inset-0 [data-slot="composer-context-strip"]';

it("gives it no ground, no edge and no blur under a new chat's field", () => {
  const strip = rule(NEW_CHAT);
  expect(strip).toContain("background: transparent;");
  expect(strip).toContain("backdrop-filter: none;");
});

it("moves nothing in it: only its ground, its blur and its ink are set", () => {
  const set = [...(rule('html[data-dp-framed] [data-slot="composer-context-strip"]') + rule(NEW_CHAT)).matchAll(/([\w-]+):/g)].map(([, name]) => name);
  expect([...new Set(set)].sort()).toEqual(["-webkit-backdrop-filter", "background", "backdrop-filter", "color"].sort());
});

it("keeps the one glass where a running chat keeps the row, over words that pass behind it", () => {
  const strip = rule('html[data-dp-framed] [data-slot="composer-context-strip"]');
  expect(strip).toContain("background: var(--dp-pane);");
  expect(strip).toContain("color: var(--muted-foreground);");
});
