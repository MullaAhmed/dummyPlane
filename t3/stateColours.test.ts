// A pull request's and its checks' states read in the Chat view as in the app's own pulls pane (src/chat/beside/pulls/marks.ts).
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { CHECK_MARKS, STATE_MARKS } from "../src/chat/beside/pulls/marks";

const css = readFileSync("t3/framed.css", "utf8").replace(/\r\n/g, "\n");
/** What framed.css makes of a variable of the page's. */
const given = (name: string) => new RegExp(`\\n  ${name}: var\\((--dp-[\\w-]+)\\)`).exec(css)?.[1];
/** The token behind a class of the app's; the accent's ink is sent to the page as --dp-ink. */
const token = (className: string) => `--${className.replace("text-", "")}`.replace("--dp-accent-ink", "--dp-ink");

it("writes each pull request state in the app's colour for it, in the page's raw colours and in its chips", () => {
  for (const [state, hue] of [["open", "emerald"], ["merged", "violet"], ["closed", "red"], ["draft", "zinc"]] as const) {
    const ours = token(STATE_MARKS[state].className);
    expect(given(`--color-${hue}-500`), state).toBe(ours);
    expect(given(`--context-chip-pr-${state}`), state).toBe(ours);
  }
});

it("writes a check's and a review's state in the app's colour for it", () => {
  // The page's: success emerald, running and awaiting amber; failed is its --destructive, the app's red already.
  for (const [status, hue] of [["success", "emerald"], ["pending", "amber"], ["action-required", "amber"]] as const)
    for (const step of [300, 400, 500, 600]) expect(given(`--color-${hue}-${step}`), status).toBe(token(CHECK_MARKS[status].className));
});

it("leaves the page's blue alone: blue and orange diffs are made of it", () => {
  expect(css).not.toMatch(/--color-(blue|orange)-\d+:/);
});

it("writes a note's and an important's alert in the ink", () => {
  expect(css).toMatch(/\[data-markdown-alert="important"\][^{]*> \[data-markdown-alert-label\] \{\n  color: var\(--dp-ink\);/);
});
