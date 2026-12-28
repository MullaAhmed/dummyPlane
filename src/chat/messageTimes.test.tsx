// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { FeedRow } from "@/engine/feed";
import { ChatBody } from "./ChatBody";
import { actionsOf, shownOf } from "./testShape";

vi.mock("@excalidraw/excalidraw", () => ({}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let host: HTMLDivElement;
const said = (id: string, text: string, extra: object = {}): FeedRow => ({ kind: "message", id, entry: { kind: "message", id, role: "user", text, streaming: false, run: 1, at: 1, createdAt: "2026-12-23T10:42:00Z", ...extra } });
const rows = [said("m1", "hi"), said("m2", "[dummyPlane] Message from Scout (a linked agent; x): on it", { by: "agent" })];

async function body(canGoBack: boolean) {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root!.render(<ChatBody shown={shownOf({ rows, canGoBack: () => canGoBack })} actions={actionsOf()} />));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
}
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
});
const times = () => [...host.querySelectorAll<HTMLElement>("[data-said-at]")];

it("hides a message's time on the canvas's card alone, by opacity: a screen reader has it always", async () => {
  await body(false);
  expect(times()).toHaveLength(2);
  for (const time of times()) {
    expect([...time.classList]).toContain("in-data-[chat]:opacity-0");
    // Bare, it would hide it in the Chat view too.
    expect([...time.classList]).not.toContain("opacity-0");
    expect(time.className).not.toMatch(/(^|[\s:])(hidden|invisible|sr-only)(\s|$)/);
    expect(time.closest("[aria-hidden]")).toBeNull();
  }
  expect(times()[0].textContent).toMatch(/^You · \d/);
});

it("shows it under the pointer, with the keyboard on the message or on the conversation, with a button beside it or not", async () => {
  for (const canGoBack of [false, true]) {
    await body(canGoBack);
    for (const time of times()) {
      for (const when of ["group-hover/said", "group-focus-within/said", "group-data-[under-pointer]/said", "group-focus-visible/log"]) expect([...time.classList]).toContain(`${when}:opacity-100`);
      const message = time.closest("[data-said]")!;
      expect(message.classList.contains("group/said")).toBe(true);
      // The person's own alone can be gone back to.
      expect(message.querySelectorAll("button")).toHaveLength(canGoBack && time === times()[0] ? 1 : 0);
      expect(time.closest('[role="log"]')!.classList.contains("group/log")).toBe(true);
    }
    await act(async () => root!.unmount());
    root = undefined;
    document.body.replaceChildren();
  }
});

it("moves nothing: on the card the time is laid over room that is kept", async () => {
  await body(false);
  const [mine, agents] = times();
  expect([...mine.classList]).toEqual(expect.arrayContaining(["in-data-[chat]:absolute", "in-data-[chat]:top-full"]));
  expect([...mine.parentElement!.classList]).toEqual(expect.arrayContaining(["relative", "in-data-[chat]:mb-1.5"]));
  // An agent's stands in its line, the last of it.
  expect(agents.className).not.toContain("absolute");
  expect(agents.nextElementSibling).toBeNull();
});
