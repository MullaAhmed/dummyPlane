// The Chat view's Settings and Usage windows stand on the app's one glass, as a dialog does, in the window and a browser.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const css = readFileSync("t3/framed.css", "utf8").replace(/\r\n/g, "\n").replace(/\/\*[\s\S]*?\*\//g, "");
const rule = (selector: string) => new RegExp(`\\n${selector.replace(/[[\]().*"=\\]/g, "\\$&")} \\{([^}]*)\\}`).exec(css)?.[1] ?? "";

it("gives the two windows a pane's tint over its blur, no ground of their own", () => {
  const window = rule("html[data-dp-framed] [data-app-modal]");
  expect(window).toContain("background: var(--dp-pane);");
  expect(window).toContain("backdrop-filter: var(--dp-over-blur);");
});

it("keeps what lies inside them a veil: the list of sections and a group's rows", () => {
  expect(rule("html[data-dp-framed] [data-app-modal] nav.bg-sidebar")).toContain("background: var(--dp-side, transparent);");
  expect(rule('html[data-dp-framed] [data-app-modal] [data-slot="settings-group"]')).toContain("background: transparent;");
});
