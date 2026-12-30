// @vitest-environment happy-dom
// The choices under the message field in the light theme, over a picture: every one of them in the app's second ink. The
// model's name was left in the page's own, 4.44:1, as its button is not the picker's box but stands in it.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const css = readFileSync("t3/framed.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const rule = [...css.matchAll(/([^{}]+)\{\s*color: var\(--muted-foreground\);\s*\}/g)].map(([, selector]) => selector!.trim()).find((selector) => selector.includes("data-composer-shortcut"))!;
const buttons = readFileSync("src/t3-overrides/apps/web/src/components/chat/ComposerModelEffort.tsx", "utf8");

it("is given to the model, the effort with its switches, and what the chat may do", () => {
  // As the page draws them (ComposerModelEffort.tsx, and its own control of the permission).
  expect(buttons).toMatch(/<span data-chat-provider-model-picker="true" data-dp-model-effort=""/);
  expect(buttons).toMatch(/<ComposerControl[^>]*data-composer-shortcut="composer\.effort"/);
  document.documentElement.setAttribute("data-dp-framed", "");
  document.body.innerHTML = `<div data-slot="composer-shell">
    <span data-chat-provider-model-picker="true" data-dp-model-effort=""><button id="model">Opus 5.5</button><button id="effort" data-composer-shortcut="composer.effort">High, Ultracode</button></span>
    <button id="mode" data-composer-shortcut="composer.mode">Auto</button>
    <button id="send" type="submit">Send</button>
  </div>`;
  const taken = [...document.querySelectorAll("button")].filter((button) => button.matches(rule)).map((button) => button.id);
  expect(taken).toEqual(["model", "effort", "mode"]);
  // The dark theme's own ink reads as it is.
  for (const one of rule.split(/,\s*(?=html)/)) expect(one).toMatch(/^html\[data-dp-framed\]:not\(\.dark\) /);
});
