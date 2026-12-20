// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ModeChoice } from "./ModeChoice";
import type { ChatMode } from "@/nodes/types";
import { modesShown } from "./useChatShown";

vi.mock("@excalidraw/excalidraw", () => ({}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;
const setMode = vi.fn<(mode: ChatMode) => void>();
const trigger = () => host.querySelector<HTMLElement>("[data-chat-mode]")!;
const rows = () => [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')];
const draw = (threadMode: ChatMode, picked?: ChatMode, works = false) => {
  const { nextMode, ...shown } = modesShown(threadMode, picked);
  return act(async () => root.render(<ModeChoice {...shown} next={nextMode} works={works} setMode={setMode} />));
};
const open = () => act(async () => void trigger().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));

beforeEach(() => {
  setMode.mockReset();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

it("names the mode the chat is in, on its button and in the list", async () => {
  await draw("auto");
  expect(trigger().getAttribute("aria-label")).toBe("Permissions: Auto");
  await open();
  expect(rows().map((row) => [row.dataset.mode, row.getAttribute("aria-checked")])).toEqual([["auto", "true"], ["edits", "false"], ["asks", "false"], ["plan", "false"]]);
});

it("says beside Auto what it does, what it still asks for and what it does not see", async () => {
  await draw("asks");
  await open();
  const said = rows()[0].textContent!;
  expect(said).toContain("Runs commands and changes files");
  expect(said).toMatch(/Still asks .*delete outside its folder.*GitHub or Linear.*pushed branch/);
  expect(said).toContain("Does not notice files being sent out");
});

it("says beside the looser ones alone that they wait, while the chat works", async () => {
  await draw("edits", undefined, true);
  await open();
  expect(rows().filter((row) => row.querySelector("[data-later]")).map((row) => row.dataset.mode)).toEqual(["auto"]);
  await draw("edits");
  expect(document.querySelector("[data-later]")).toBeNull();
});

it("shows a looser one beside the one in force until the chat takes it", async () => {
  await draw("asks", "auto", true);
  expect(trigger().getAttribute("aria-label")).toBe("Permissions: Ask first, then Auto from its next turn");
  expect(host.querySelector<HTMLElement>("[data-next-mode]")!.dataset.nextMode).toBe("auto");
  await open();
  expect(rows().filter((row) => row.getAttribute("aria-checked") === "true").map((row) => row.dataset.mode)).toEqual(["auto"]);
  await draw("auto");
  expect(host.querySelector("[data-next-mode]")).toBeNull();
});

it("shows a stricter one as in force at once, and the way back to the engine's own as no wait", async () => {
  await draw("auto", "asks", true);
  expect(trigger().getAttribute("aria-label")).toBe("Permissions: Ask first");
  expect(host.querySelector("[data-next-mode]")).toBeNull();
  await open();
  expect(document.querySelector("[data-later]")).toBeNull();
});

it("offers no mode that asks for nothing at all", async () => {
  await draw("auto");
  await open();
  expect(document.body.textContent).not.toMatch(/full access|bypass|never asks/i);
});

it("asks for the mode picked, and shows it only once the chat says so", async () => {
  await draw("auto");
  await open();
  await act(async () => rows()[2].click());
  expect(setMode.mock.calls).toEqual([["asks"]]);
  expect(trigger().dataset.chatMode).toBe("auto");
  await draw("asks");
  expect(trigger().dataset.chatMode).toBe("asks");
});
