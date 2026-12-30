// @vitest-environment happy-dom
/** The two buttons under a chat's field: its model and its effort, with Fast and Ultracode under it. */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { engineModelsStore } from "@/agents/engineModels";
import { subagentSettingsStore } from "@/app/subagentSettings";
import { proxyModelsStore } from "@/modelProxy/models";
import { ChatBody } from "./ChatBody";
import type { ChatShown } from "./shown";
import { actionsOf, shownOf } from "./testShape";

vi.mock("@excalidraw/excalidraw", () => ({}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LEVELS = ["low", "medium", "high", "xhigh", "max"] as const;
let root: Root;
let host: HTMLDivElement;
let actions: ReturnType<typeof actionsOf>;
const draw = (extra: Partial<ChatShown> = {}) => act(async () => root.render(<ChatBody shown={shownOf(extra)} actions={actions} />));
const press = (at: Element, key: string) => act(async () => void at.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
const openModels = () => press(host.querySelector('[aria-label^="Model:"]')!, "Enter");
/** Closed, and the focus back on its button, which comes a moment later: what opens before that closes again. */
const closeMenu = async () => {
  await press(menu(), "Escape");
  await vi.waitFor(() => expect(document.querySelector("[data-model-menu]")).toBeNull());
  await act(async () => void (await new Promise((done) => setTimeout(done, 20))));
};
const menu = () => document.querySelector<HTMLElement>("[data-model-menu]")!;
const rows = () => [...menu().querySelectorAll('[role="menuitemradio"]')].map((row) => row.textContent);
const older = () => menu().querySelector<HTMLElement>("[data-older-models]");
const search = () => menu().querySelector<HTMLInputElement>('[role="searchbox"]');
const type = (words: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search(), words);
    search()!.dispatchEvent(new Event("input", { bubbles: true }));
  });

beforeEach(() => {
  engineModelsStore.setState({
    models: [
      { model: "claude-fable-5-2", levels: LEVELS, switches: ["fast", "ultracode"] },
      { model: "claude-opus-4-8", levels: LEVELS, switches: ["fast"] },
      { model: "claude-fable-5-1", levels: LEVELS, switches: [] },
      { model: "claude-opus-4-6", levels: LEVELS, switches: [], windows: [{ id: "200k", name: "200k" }, { id: "1m", name: "1M", usual: true }] },
    ],
  });
  actions = actionsOf();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  engineModelsStore.setState({ models: [] });
  proxyModelsStore.setState({ list: { state: "unread" } });
});

it("lists the four models by name, no search over so few, and the older ones behind a last row", async () => {
  await draw({ model: "claude-opus-5-6" });
  await openModels();
  expect(rows()).toEqual(["Haiku 5.5", "Sonnet 5.6", "Opus 5.6", "Fable 5.2"]);
  expect(search()).toBeNull();
  expect(older()!.getAttribute("aria-expanded")).toBe("false");
  await act(async () => older()!.click());
  expect(rows().slice(4)).toEqual(["Opus 4.8", "Fable 5.1", "Opus 4.6"]);
  const row = [...menu().querySelectorAll<HTMLElement>('[role="menuitemradio"]')].find((one) => one.textContent === "Opus 4.8")!;
  await act(async () => row.click());
  expect(actions.setModel).toHaveBeenCalledExactlyOnceWith("claude-opus-4-8");
});

it("opens with the older ones unfolded while one of them is in use, and folded again after", async () => {
  await draw({ model: "claude-opus-4-8" });
  await openModels();
  expect(older()!.getAttribute("aria-expanded")).toBe("true");
  expect(menu().querySelector('[aria-checked="true"]')!.textContent).toBe("Opus 4.8");
  await closeMenu();
  await draw({ model: "claude-opus-5-6" });
  await openModels();
  expect(older()!.getAttribute("aria-expanded")).toBe("false");
});

it("sets the proxy's models apart under their heading, with a search over a long list whose Enter picks the first found", async () => {
  proxyModelsStore.setState({ list: { state: "ready", names: ["claude-opus-5-6", ...Array.from({ length: 8 }, (_, at) => `house/model-${at}`)] } });
  await draw({ model: "claude-opus-5-6" });
  await openModels();
  expect(menu().textContent).toContain("From your model proxy");
  expect(older()).toBeNull();
  await type("nothing such");
  expect(menu().textContent).toContain("No model by that name");
  await type("model-6");
  expect(rows()).toEqual(["house/model-6"]);
  await press(search()!, "Enter");
  expect(actions.setModel).toHaveBeenCalledExactlyOnceWith("house/model-6");
  expect(document.querySelector("[data-model-menu]")).toBeNull();
});

it("says a pick counts from the next message while the chat works, over both", async () => {
  await draw({ model: "claude-opus-5-6" });
  await openModels();
  expect(menu().textContent).toContain("For its next turns");
  await closeMenu();
  await draw({ model: "claude-opus-5-6", phase: "running" });
  await openModels();
  expect(menu().textContent).toContain("From your next message");
  await closeMenu();
  await press(host.querySelector("[data-chat-effort]")!, "Enter");
  expect(document.body.textContent).toContain("How hard it thinks, from your next message");
});

it("offers Fast and Ultracode under the effort where the model has them, and marks them on the button while on", async () => {
  const effort = () => host.querySelector<HTMLElement>("[data-chat-effort]")!;
  const offered = () => [...document.querySelectorAll<HTMLElement>("[data-model-switch]")];
  await draw({ model: "claude-fable-5-2", effort: "high", fast: true });
  expect(effort().getAttribute("aria-label")).toBe("Effort: High, Fast");
  expect(effort().querySelector('[data-mark="fast"]')).not.toBeNull();
  expect(effort().querySelector('[data-mark="ultracode"]')).toBeNull();
  await press(effort(), "Enter");
  expect(offered().map((one) => [one.getAttribute("aria-label"), one.getAttribute("aria-checked")])).toEqual([["Fast", "true"], ["Ultracode", "false"]]);
  for (const one of offered()) await act(async () => one.click());
  expect(actions.setSwitch.mock.calls).toEqual([["fast", false], ["ultracode", true]]);
  await draw({ model: "claude-opus-5-6", effort: "high", fast: true });
  expect(offered()).toEqual([]);
  expect(effort().getAttribute("aria-label")).toBe("Effort: High");
});

it("says of Ultracode what comes of it, and follows the setting while it is open", async () => {
  await draw({ model: "claude-fable-5-2", effort: "high" });
  await press(host.querySelector("[data-chat-effort]")!, "Enter");
  const said = () => document.querySelector('[data-model-switch="ultracode"]')!.parentElement!.textContent;
  expect(said()).toContain("each on its own card");
  await act(async () => subagentSettingsStore.setState({ terminals: false }));
  expect(said()).toBe("UltracodeSplits big tasks among many agents");
  await act(async () => subagentSettingsStore.setState({ terminals: true }));
});

it("names an alias by the model it runs, marks that one's row, and offers what it has", async () => {
  await draw({ model: "fable", effort: "high", ultracode: true });
  expect(host.querySelector('[aria-label^="Model:"]')!.textContent).toBe("Fable 5.2");
  expect(host.querySelector("[data-chat-effort]")!.getAttribute("aria-label")).toBe("Effort: High, Ultracode");
  await openModels();
  expect(rows()).toEqual(["Haiku 5.5", "Sonnet 5.6", "Opus 5.6", "Fable 5.2"]);
  const marked = menu().querySelector<HTMLElement>('[aria-checked="true"]')!;
  expect(marked.textContent).toBe("Fable 5.2");
  await act(async () => marked.click());
  expect(actions.setModel).not.toHaveBeenCalled();
});

it("offers the context window under them only where the model has a choice, the usual one marked until another is picked", async () => {
  const sizes = () => [...document.querySelectorAll<HTMLElement>("[data-context-window] button")];
  const marked = () => sizes().filter((one) => one.getAttribute("aria-checked") === "true").map((one) => one.textContent);
  await draw({ model: "claude-opus-4-6", effort: "high" });
  await press(host.querySelector("[data-chat-effort]")!, "Enter");
  expect(sizes().map((one) => one.textContent)).toEqual(["200k", "1M"]);
  expect(marked()).toEqual(["1M"]);
  for (const one of sizes()) await act(async () => one.click());
  expect(actions.setSwitch.mock.calls).toEqual([["contextWindow", "200k"]]);
  await draw({ model: "claude-opus-4-6", effort: "high", contextWindow: "200k" });
  expect(marked()).toEqual(["200k"]);
  await draw({ model: "claude-fable-5-2", effort: "high", contextWindow: "200k" });
  expect(sizes()).toEqual([]);
});
