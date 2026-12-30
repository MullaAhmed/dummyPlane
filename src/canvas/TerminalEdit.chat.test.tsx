// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { engineModelsStore } from "@/agents/engineModels";
import { setChatEffort, setChatModel, setChatSwitch } from "@/engine/chatCommands";
import { setChatMode } from "@/engine/chatModePicker";
import { applyChoicesAtRest } from "@/engine/together/rechoose";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { launchEdited } from "./launchRestart";
import { TerminalEdit } from "./TerminalEdit";

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "immediately" }, mutateElement: vi.fn() }));
vi.mock("@/engine/chatCommands", () => ({ setChatModel: vi.fn(() => Promise.resolve(true)), setChatEffort: vi.fn(() => Promise.resolve(true)), setChatSwitch: vi.fn(() => Promise.resolve(true)) }));
vi.mock("@/engine/chatModePicker", () => ({ setChatMode: vi.fn(() => Promise.resolve(true)) }));
vi.mock("@/engine/together/rechoose", () => ({ applyChoicesAtRest: vi.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

/** A chat run by the engine, at rest, on Opus, asking first. */
const chat = (patch: Partial<TerminalPayload> = {}): TerminalPayload => ({
  title: "Superman",
  name: "Superman",
  agent: "claude",
  cwd: "D:/repo",
  shell: "default",
  command: "",
  engine: { threadId: "thread-superman", model: "claude-opus-5-6", mode: "asks" },
  ...patch,
});

async function open(payload: TerminalPayload) {
  await nodesStore.getState().create("superman", { workspaceId: "w1", kind: "terminal", payload });
  await act(async () => root.render(<TerminalEdit nodeId="superman" onFold={() => {}} />));
}

const text = () => host.textContent ?? "";
const select = (label: string) => host.querySelector<HTMLButtonElement>(`button[role="combobox"][aria-label="${label}"], button[aria-haspopup="menu"][aria-label^="${label}:"]`);

/** Picks `option` in the select named `label` (Radix: the trigger opens on a pointer press, the item takes a click). */
async function choose(label: string, option: string) {
  const trigger = select(label)!;
  await act(async () => trigger.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, ctrlKey: false, pointerType: "mouse" })));
  const item = [...document.querySelectorAll<HTMLElement>('[role="option"], [role="menuitemradio"]')].find((one) => one.textContent?.trim() === option);
  expect(item, option).toBeDefined();
  await act(async () => item!.click());
}

beforeEach(() => {
  mockIPC(() => undefined);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  vi.clearAllMocks();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  document.body.replaceChildren();
  nodesStore.setState({ nodes: {} });
  clearMocks();
});

describe("a chat's Edit panel: what it runs with is the engine's", () => {
  it("shows its model, its effort and its permissions as the chat's, and nothing of a process", async () => {
    await open(chat());
    expect(select("Model")!.textContent).toContain("Opus 5.6");
    expect(select("Permissions")!.textContent).toContain("Ask first");
    expect(text()).toContain("Asks before each edit and command");
    expect(text()).toContain("A chat stays in the folder it started in");
    // Remote Control, the account, the shell and a move to another folder act on a process: a chat has none.
    expect(text()).not.toContain("Remote Control");
    expect(select("Shell")).toBeNull();
    expect(host.querySelector('button[aria-label="Change folder"]')).toBeNull();
    expect(text()).toContain("Manager");
  });

  it("offers Fast and Ultracode under the effort for a model that has them, and the older models as its own picker does", async () => {
    engineModelsStore.setState({ models: [{ model: "claude-opus-4-8", levels: ["low", "high"], switches: ["fast"] }] });
    await open(chat({ engine: { threadId: "thread-superman", model: "claude-opus-4-8", mode: "asks", fast: true } }));
    const fast = [...host.querySelectorAll<HTMLElement>("[data-model-switch]")];
    expect(fast.map((one) => [one.getAttribute("aria-label"), one.getAttribute("aria-checked")])).toEqual([["Fast", "true"]]);
    await act(async () => fast[0].click());
    expect(setChatSwitch).toHaveBeenCalledWith("superman", "fast", false);
    // Unfolded, as the one in use is among them.
    await choose("Model", "Opus 4.8");
    expect(setChatModel).not.toHaveBeenCalled();
    engineModelsStore.setState({ models: [] });
  });

  it("names an alias by the model it runs, with its switches, and one with its window in its name the same way", async () => {
    engineModelsStore.setState({ models: [{ model: "claude-opus-5-6", aliases: ["opus"], levels: ["low", "high"], switches: ["ultracode"] }] });
    await open(chat({ engine: { threadId: "thread-superman", model: "opus", mode: "asks", ultracode: true } }));
    const switches = () => [...host.querySelectorAll<HTMLElement>("[data-model-switch]")];
    expect(select("Model")!.textContent).toBe("Opus 5.6");
    expect(switches().map((one) => one.getAttribute("aria-checked"))).toEqual(["true"]);
    await act(async () => switches()[0].click());
    expect(setChatSwitch).toHaveBeenCalledWith("superman", "ultracode", false);
    await act(async () => root.render(null));
    await open(chat({ engine: { threadId: "thread-superman", model: "opus[1m]", mode: "asks", ultracode: true } }));
    expect(select("Model")!.textContent).toBe("Opus 5.6 · 1M");
    expect(switches().map((one) => one.getAttribute("aria-checked"))).toEqual(["true"]);
    engineModelsStore.setState({ models: [] });
  });

  it("has Haiku 4.5's Thinking where another model has its effort, on until it is turned off", async () => {
    engineModelsStore.setState({ models: [{ model: "claude-haiku-4-5", levels: [], switches: ["thinking"] }] });
    await open(chat({ engine: { threadId: "thread-superman", model: "claude-haiku-4-5", mode: "asks" } }));
    const only = host.querySelector<HTMLElement>("[data-model-switch]")!;
    expect([only.getAttribute("aria-label"), only.getAttribute("aria-checked"), host.querySelector("[role=slider]")]).toEqual(["Thinking", "true", null]);
    await act(async () => only.click());
    expect(setChatSwitch).toHaveBeenCalledWith("superman", "thinking", false);
    engineModelsStore.setState({ models: [] });
  });

  it("offers the context window of a model with a choice, as its own effort does", async () => {
    engineModelsStore.setState({ models: [{ model: "claude-opus-4-6", levels: ["low", "high"], switches: [], windows: [{ id: "200k", name: "200k", usual: true }, { id: "1m", name: "1M" }] }] });
    await open(chat({ engine: { threadId: "thread-superman", model: "claude-opus-4-6", mode: "asks" } }));
    const sizes = [...host.querySelectorAll<HTMLElement>("[data-context-window] button")];
    expect(sizes.map((one) => [one.textContent, one.getAttribute("aria-checked")])).toEqual([["200k", "true"], ["1M", "false"]]);
    await act(async () => sizes[1].click());
    expect(setChatSwitch).toHaveBeenCalledWith("superman", "contextWindow", "1m");
    engineModelsStore.setState({ models: [] });
  });

  it("changes its model and its permissions in the engine, as its own pickers do", async () => {
    await open(chat());
    await choose("Model", "Sonnet 5.6");
    expect(setChatModel).toHaveBeenCalledWith("superman", "claude-sonnet-5-6");
    await choose("Permissions", "Auto");
    expect(setChatMode).toHaveBeenCalledWith("superman", "auto");
    expect(setChatEffort).not.toHaveBeenCalled();
  });

  it("says a looser mode picked while it works waits for its next turn", async () => {
    await open(chat({ engine: { threadId: "thread-superman", model: "claude-opus-5-6", mode: "asks", next: "auto", launched: true } }));
    expect(text()).toContain("then Auto from its next turn");
  });

  it("takes a changed preset, list or output style with a new kit once it rests, never a process's restart", async () => {
    await open(chat());
    launchEdited("superman");
    launchEdited("superman", "list");
    expect(applyChoicesAtRest).toHaveBeenCalledTimes(2);
    expect(applyChoicesAtRest).toHaveBeenCalledWith("superman");
  });
});
