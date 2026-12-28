// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { FeedRow } from "@/engine/feed";
import { ChatBody } from "./ChatBody";
import type { ChatShown } from "./shown";
import { actionsOf, shownOf } from "./testShape";

vi.mock("@excalidraw/excalidraw", () => ({}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;
const actions = actionsOf();
const draw = (extra: Partial<ChatShown>) => act(async () => root.render(<ChatBody shown={shownOf(extra)} actions={actions} />));
const field = () => host.querySelector("textarea");
const button = (name: string) => [...host.querySelectorAll("button")].find((one) => (one.getAttribute("aria-label") ?? one.textContent) === name);
const enter = () => act(async () => void field()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
const WAITS: FeedRow = { kind: "message", id: "m1", entry: { kind: "message", id: "m1", role: "user", text: "Fix the login", streaming: false, pending: true, waits: true, run: 1, at: 0 } };

beforeEach(() => {
  vi.clearAllMocks();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

it("has its field while the engine starts, with its model and mode, and keeps the keyboard when the chat can talk", async () => {
  await draw({ link: { state: "connecting" }, draft: "Fix the login" });
  expect(host.textContent).toContain("Starting the engine");
  const first = field()!;
  await act(async () => first.focus());
  await enter();
  expect(actions.send).toHaveBeenCalledTimes(1);
  expect(host.querySelector("[data-chat-mode]")).not.toBeNull();
  await draw({ link: { state: "ready" }, draft: "and more" });
  expect(field()).toBe(first);
  expect(document.activeElement).toBe(first);
});

it("lets a picture still here go with the message, and holds it back only for one that failed", async () => {
  await draw({ link: { state: "connecting" }, files: [{ id: "f1", name: "a.png", image: true, state: { status: "uploading", progress: 0 } }] });
  await enter();
  expect(actions.send).toHaveBeenCalledTimes(1);
  await draw({ link: { state: "connecting" }, files: [{ id: "f1", name: "a.png", image: true, state: { status: "failed", reason: "Too large" } }] });
  await enter();
  expect(actions.send).toHaveBeenCalledTimes(1);
});

it("shows what waits, which can be taken away", async () => {
  await draw({ link: { state: "connecting" }, rows: [WAITS] });
  expect(host.textContent).toContain("Goes when the engine is ready");
  expect(button("Send again")).toBeUndefined();
  await act(async () => button("Remove")!.click());
  expect(actions.discard).toHaveBeenCalledWith("m1");
});

it("says a start that failed in plain words over the field, the words kept and nothing sent", async () => {
  await draw({ link: { state: "error", message: "The engine did not answer in time" }, rows: [WAITS], draft: "and the logout" });
  expect(host.textContent).toContain("Fix the login");
  expect(field()!.value).toBe("and the logout");
  expect(host.textContent).toContain("What you write is kept");
  expect(button("Try again")).toBeDefined();
  await enter();
  expect(actions.send).not.toHaveBeenCalled();
});

it("has no field for a chat that was deleted", async () => {
  await draw({ link: { state: "gone" }, rows: [WAITS] });
  expect(field()).toBeNull();
});

it("says what of the message stands in the Chat view alone, and nothing when all of it is here", async () => {
  await draw({ draft: "why", elsewhere: ["terminal", "reply"] });
  expect(host.textContent).toContain("Stays in the Chat view, not sent from here: terminal lines, the reply you quote");
  await draw({ draft: "why", elsewhere: [] });
  expect(host.textContent).not.toContain("Stays in the Chat view");
});
