// The whole app's Chats tab frames the Chat page at its own address: one app to the eye. A pane like the other tabs', the
// background running from the window into the page (./ground.test.ts), and the brand once, in the bar.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const read = (file: string) => readFileSync(file, "utf8").replace(/\r\n/g, "\n");

it("stands under the bar as the other tabs do, and has the screen where there is no room for the bar", () => {
  expect(read("src/follower/Chats.tsx")).toContain('fits ? "inset-x-3 top-[58px] bottom-3 overflow-hidden rounded-xl dp-glass-strong" : "inset-0"');
});

it("says the brand once: the bar over the page carries it", () => {
  expect(read("t3/bridge.ts")).toContain('if (window.parent !== window) document.documentElement.dataset.dpBarred = "";');
  expect(read("t3/cohesive.css")).toContain('html[data-dp-barred] [data-sidebar="sidebar"] a[href="/"] {\n  display: none;');
});
