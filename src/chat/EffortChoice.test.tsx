// @vitest-environment happy-dom
import { engineModelsStore } from "@/agents/engineModels";
import { proxyModelsStore } from "@/modelProxy/models";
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
const thumb = () => document.querySelector<HTMLElement>("[role=slider]")!;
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

it("says a level with none chosen yet, the engine's own, never the bare word", async () => {
  await draw({ model: "claude-opus-5-6" });
  expect(trigger().textContent).toBe("Medium");
  await draw({ model: "claude-sonnet-5-5" });
  expect(trigger().textContent).toBe("High");
});

it("opens a slider of the five levels, on the one in force, with no stop that names none", async () => {
  await draw({ effort: "high" });
  await open();
  expect(["aria-valuemin", "aria-valuemax", "aria-valuenow", "aria-valuetext"].map((name) => thumb().getAttribute(name))).toEqual(["1", "5", "3", "High"]);
  expect(document.activeElement).toBe(thumb());
});

it("sets the level the slider is moved to", async () => {
  await draw({ effort: "high" });
  await open();
  await act(async () => void thumb().dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true })));
  await act(async () => void thumb().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true })));
  expect(actions.setEffort.mock.calls).toEqual([["max"], ["medium"]]);
});

it("shows no effort for a model that takes none", async () => {
  await draw({ model: "claude-haiku-4-5" });
  expect(trigger()).toBeNull();
});

it("has the one switch of a model that may think or not in the slider's place, and says it on the button", async () => {
  await draw({ model: "claude-haiku-4-5" });
  // The engine's list comes after the chat is drawn: the button too, with its keys kept from the canvas.
  await act(async () => engineModelsStore.setState({ models: [{ model: "claude-haiku-4-5", levels: [], switches: ["thinking"] }] }));
  expect([trigger().textContent, trigger().getAttribute("aria-label")]).toEqual(["Thinking", "Thinking"]);
  const heard = vi.fn();
  document.addEventListener("keydown", heard);
  await open();
  document.removeEventListener("keydown", heard);
  expect(heard).not.toHaveBeenCalled();
  expect(thumb()).toBeNull();
  const only = document.querySelector<HTMLElement>("[data-model-switch]")!;
  expect([only.dataset.modelSwitch, only.getAttribute("aria-checked"), document.activeElement === only]).toEqual(["thinking", "true", true]);
  await act(async () => only.click());
  expect(actions.setSwitch.mock.calls).toEqual([["thinking", false]]);
  await draw({ model: "claude-haiku-4-5", thinking: false });
  expect([trigger().textContent, only.getAttribute("aria-checked")]).toEqual(["No thinking", "false"]);
  await act(async () => engineModelsStore.setState({ models: [] }));
});

it("lets no key of the open slider reach the canvas, which would close the agent on Backspace", async () => {
  await draw({ effort: "high" });
  await open();
  const heard = vi.fn();
  document.addEventListener("keydown", heard);
  for (const key of ["Backspace", "Delete", "ArrowLeft", "a"]) await act(async () => void thumb().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
  document.removeEventListener("keydown", heard);
  expect(heard).not.toHaveBeenCalled();
});

it("offers a proxy's model the levels it takes, on the one that will run", async () => {
  proxyModelsStore.setState({ list: { state: "ready", names: ["gpt-6.1-sol"], levels: { "gpt-6.1-sol": ["low", "medium", "high"] } } });
  await draw({ model: "gpt-6.1-sol", effort: "max" });
  expect(trigger().textContent).toBe("High");
  await open();
  expect(thumb().getAttribute("aria-valuemax")).toBe("3");
  proxyModelsStore.setState({ list: { state: "unread" } });
});

it("leaves the permissions out of the field where the card's foot has them", async () => {
  await draw({}, true);
  expect(host.querySelector("[data-chat-mode]")).toBeNull();
  await draw();
  expect(host.querySelector("[data-chat-mode]")).not.toBeNull();
});
