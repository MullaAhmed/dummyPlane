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

it("changes nothing in a browser of the person's: every rule is for the page in the app's window", () => {
  expect(selectors.length).toBeGreaterThan(5);
  for (const list of selectors) for (const one of parts(list)) expect(one.trim(), one).toMatch(/^html\[data-dp-framed\]/);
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
