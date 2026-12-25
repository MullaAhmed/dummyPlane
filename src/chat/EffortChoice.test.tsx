// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ChatShown } from "./shown";
import { ChatBody } from "./ChatBody";
import { actionsOf, shownOf } from "./testShape";

vi.mock("@excalidraw/excalidraw", () => ({}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;
let actions: ReturnType<typeof actionsOf>;
const trigger = () => host.querySelector<HTMLElement>("[data-chat-effort]")!;
const rows = () => [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')];
const draw = (extra: Partial<ChatShown> = {}, modeInFoot = false) => act(async () => root.render(<ChatBody shown={shownOf(extra)} actions={actions} modeInFoot={modeInFoot} />));
const open = () => act(async () => void trigger().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));

beforeEach(() => {
  actions = actionsOf();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

it("stands beside the model and names the level chosen", async () => {
  await draw({ effort: "high" });
  expect(trigger().textContent).toBe("High");
  expect(trigger().getAttribute("aria-label")).toBe("Effort: High");
  expect(trigger().previousElementSibling?.getAttribute("aria-label")).toMatch(/^Model: /);
});

it("says Effort with none chosen, never Auto, a permission's name", async () => {
  await draw();
  expect(trigger().textContent).toBe("Effort");
  await open();
  expect(rows().map((row) => row.getAttribute("aria-checked"))).toEqual(["true", "false", "false", "false", "false", "false"]);
});

it("sets the level picked, and the first line gives it back to the settings", async () => {
  await draw({ effort: "high" });
  await open();
  await act(async () => rows()[5].click());
  await open();
  await act(async () => rows()[0].click());
  expect(actions.setEffort.mock.calls).toEqual([["max"], [undefined]]);
});

it("leaves the permissions out of the field where the card's foot has them", async () => {
  await draw({}, true);
  expect(host.querySelector("[data-chat-mode]")).toBeNull();
  await draw();
  expect(host.querySelector("[data-chat-mode]")).not.toBeNull();
});
