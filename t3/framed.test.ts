import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { clientColours } from "../src/chat/client/colours";

// A rule inside @media is read as the others: the line that opens the block is taken out, its brace at the end matches nothing.
const css = readFileSync("t3/framed.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/@media[^{]*\{/g, "");
/** Each rule's selector, a list of them on one line. */
const selectors = [...css.matchAll(/([^{}]+)\{[^{}]*\}/g)].map(([, one]) => one!.replace(/\s+/g, " ").trim());
/** The commas between selectors, not those inside :is(). */
const parts = (list: string) => {
  let deep = 0;
  return [...list].reduce((all, at) => {
    if (at === "(") deep++;
    if (at === ")") deep--;
    if (at === "," && deep === 0) all.push("");
    else all[all.length - 1] += at;
    return all;
  }, [""]);
};

it("holds every rule for a page of ours alone, the app's window and a paired browser alike", () => {
  expect(selectors.length).toBeGreaterThan(5);
  for (const list of selectors) for (const one of parts(list)) expect(one.trim(), one).toMatch(/^html\[data-dp-framed\]/);
  // Both say so: the app's answer, and a paired browser's own start.
  const bridge = readFileSync("t3/bridge.ts", "utf8").replace(/\r\n/g, "\n");
  expect(bridge).toContain('if (isRemote(window)) {\n  // A paired browser\'s page wears what the window\'s does (`./framed.css`): the app sends it the same tokens.\n  document.documentElement.dataset.dpFramed = "";');
});

/** The rules that are the window's alone, each with why. */
const WINDOW_ONLY: Record<string, string> = {
  'html[data-dp-window] [data-sidebar="sidebar"] a[href="/"]': "the app's title bar right over the page carries the brand; a browser has none, but for the whole app's Chats tab (data-dp-barred)",
};

/** And those a paired browser has alone, each with why. */
const BROWSER_ONLY: Record<string, string> = {
  'html[data-dp-framed]:not([data-dp-window]) [data-slot="toast-viewport"]': "with no bar and rail beside the page the field reaches under the notices: they stand above it",
};

it("keeps to a browser alone only what stands elsewhere there", () => {
  expect(selectors.filter((list) => list.includes(":not([data-dp-window])"))).toEqual(Object.keys(BROWSER_ONLY));
});

it("keeps to the window only what a browser has no window for", () => {
  const all = ["t3/cohesive.css", "t3/parts.css", "t3/framed.css"].flatMap((file) => [...readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/(html\[data-dp-window\][^{},]*)[{,]/g)].map(([, one]) => one!.trim()));
  expect(all).toEqual(Object.keys(WINDOW_ONLY));
});

it("reads no token of the app's that the page is not sent", () => {
  const sent = new Set(Object.keys(clientColours((name) => name, "window")));
  const own = new Set([...css.matchAll(/(--dp-[\w-]+)\s*:/g)].map(([, name]) => name!));
  for (const [, name, rest] of css.matchAll(/var\((--(?:dp|app-theme)-[\w-]+)([,)])/g)) {
    // `--dp-toasts` is written by ./toasts.ts, and has its fallback.
    if (rest === ",") continue;
    expect(sent.has(name!) || own.has(name!), name).toBe(true);
  }
});
