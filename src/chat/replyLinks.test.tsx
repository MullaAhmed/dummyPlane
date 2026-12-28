// @vitest-environment happy-dom
/** What can be pressed in a reply on a card: addresses of the web, and files of the chat's folder. */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { FeedRow } from "@/engine/feed";
import { openUrl } from "@/host";
import { ChatBody } from "./ChatBody";
import { actionsOf, shownOf } from "./testShape";

vi.mock("@/host", async (real) => ({ ...(await real<object>()), openUrl: vi.fn(() => Promise.resolve()) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;
const openFile = vi.fn();
async function reply(text: string) {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  const rows: FeedRow[] = [{ kind: "message", id: "m", entry: { kind: "message", id: "m", role: "assistant", text, streaming: false, run: 1, at: 1 } }];
  await act(async () => root.render(<ChatBody shown={shownOf({ rows, folder: "C:/code/shop" })} actions={{ ...actionsOf(), openFile }} />));
}
const links = () => [...host.querySelectorAll<HTMLButtonElement>('[role="log"] button:not([data-copy])')];
const press = async (words: string) => act(async () => links().find((one) => one.textContent === words)!.click());

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.clearAllMocks();
});

it("opens an address in the browser, however it is written, without what closes the sentence", async () => {
  await reply("See https://x.dev/a_b_c. Or <https://y.dev>, (https://z.dev/a_(b)) and [docs](https://w.dev), **https://v.dev**.");
  expect(links().map((one) => one.textContent)).toEqual(["https://x.dev/a_b_c", "https://y.dev", "https://z.dev/a_(b)", "docs", "https://v.dev"]);
  for (const one of links()) await act(async () => one.click());
  expect(vi.mocked(openUrl).mock.calls.map(([url]) => url)).toEqual(["https://x.dev/a_b_c", "https://y.dev", "https://z.dev/a_(b)", "https://w.dev", "https://v.dev"]);
});

it("opens a file of the chat's folder, at its line, from a link or from code", async () => {
  await reply("[the guard](src/auth/guard.ts#L7) and `src/auth/session.ts:3`, not `npm test`.");
  await press("the guard");
  await press("src/auth/session.ts:3");
  expect(openFile.mock.calls).toEqual([["src/auth/guard.ts", 7], ["src/auth/session.ts", 3]]);
  expect(links()).toHaveLength(2);
});

it("opens nothing else: another scheme, a file outside the folder, HTML, or an address inside a link's words", async () => {
  await reply('[a](javascript:alert(1)) [b](file:///C:/code/shop/a.ts) [c](../b.ts) [d](vscode://x) [e](mailto:a@b.c) ftp://x.dev <a href="https://x.dev">f</a> [https://good.dev](https://other.dev)');
  expect(links().map((one) => one.textContent)).toEqual(["https://x.dev", "https://good.dev"]);
  expect(host.querySelector('[role="log"] a')).toBeNull();
  expect(links()[1].querySelector("button")).toBeNull();
  await press("https://good.dev");
  expect(vi.mocked(openUrl).mock.calls).toEqual([["https://other.dev"]]);
});
