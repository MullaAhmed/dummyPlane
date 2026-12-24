// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { sendCommand } from "@/agents/broadcast";
import { canvasStore, EMPTY_VIEW } from "@/canvas/canvasStore";
import type { SceneFrame } from "@/canvas/groups";
import { nodesStore, type NodeRecord } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { CommandBar } from "./CommandBar";
import { focusCommandBar } from "./commandBarFocus";

vi.mock("@/agents/broadcast", () => ({ sendCommand: vi.fn(() => Promise.resolve()) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const terminal = (name: string): NodeRecord => ({ workspaceId: "w1", kind: "terminal", payload: { title: name, name, agent: "claude", cwd: "C:/code", shell: "default", command: "" } });

let host: HTMLDivElement;
let root: Root;
let other: HTMLButtonElement;

beforeEach(async () => {
  mockIPC(() => undefined);
  vi.mocked(sendCommand).mockClear();
  nodesStore.setState({ nodes: { t1: terminal("Cyborg"), t2: terminal("Robin"), t3: terminal("Flash") } });
  canvasStore.setState({ nodeIds: ["t1", "t2", "t3"], frames: [], view: EMPTY_VIEW });
  terminalStatusStore.setState({ statuses: { t1: { state: "running" }, t2: { state: "running" }, t3: { state: "running" } } });
  document.body.innerHTML = "";
  other = document.body.appendChild(document.createElement("button"));
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root.render(<CommandBar />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  clearMocks();
  canvasStore.setState({ nodeIds: [], frames: [], view: EMPTY_VIEW });
  nodesStore.setState({ nodes: {} });
  terminalStatusStore.setState({ statuses: {} });
});

const bar = () => host.querySelector<HTMLElement>("[data-command-bar]")!;
const field = () => host.querySelector("textarea")!;
const shown = () => !bar().hidden;
const select = (...ids: string[]) => act(async () => canvasStore.setState({ view: { ...EMPTY_VIEW, selectedIds: ids } }));
const call = () => act(async () => void focusCommandBar());
const press = (key: string) => act(async () => void field().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
async function type(value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field(), value);
    field().setSelectionRange(value.length, value.length);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("one field to write in", () => {
  it("is there with no agent on the canvas, and Escape cannot take the only field away", async () => {
    await act(async () => canvasStore.setState({ nodeIds: [] }));
    expect(shown()).toBe(true);
    await act(async () => field().focus());
    await press("Escape");
    expect(shown()).toBe(true);
  });

  it("is away with agents on the canvas, one selected or none: each has its own field", async () => {
    expect(shown()).toBe(false);
    await select("t1");
    expect(shown()).toBe(false);
  });

  it("is there while several are selected, one by one or as a group, and goes with the selection", async () => {
    await select("t1", "t2");
    expect(shown()).toBe(true);
    await select("t1");
    expect(shown()).toBe(false);
    const group = { id: "g", name: "Team", memberIds: ["t1", "t2"], group: { folded: false }, x: 0, y: 0, width: 1, height: 1 } as unknown as SceneFrame;
    await act(async () => canvasStore.setState({ frames: [group] }));
    await select("g");
    expect(shown()).toBe(true);
  });

  it("comes when called, with the keyboard, reaches an agent by its name, and goes on Escape, the keyboard back where it was", async () => {
    other.focus();
    await call();
    expect(shown()).toBe(true);
    expect(document.activeElement).toBe(field());
    await type("@flash run the tests");
    await press("Enter");
    expect(sendCommand).toHaveBeenCalledWith(["t3"], "run the tests");
    // Still there for the next line.
    expect(shown()).toBe(true);
    await press("Escape");
    expect(shown()).toBe(false);
    expect(document.activeElement).toBe(other);
  });

  it("goes when the keyboard leaves it empty", async () => {
    await call();
    await act(async () => other.focus());
    expect(shown()).toBe(false);
  });

  it("stays with words not sent, and keeps them when Escape takes it away", async () => {
    await call();
    await type("half a sentence");
    await act(async () => other.focus());
    expect(shown()).toBe(true);
    await act(async () => field().focus());
    await press("Escape");
    expect(shown()).toBe(false);
    expect(field().value).toBe("half a sentence");
    await call();
    expect(shown()).toBe(true);
    expect(field().value).toBe("half a sentence");
  });

  it("closes an open list on the first Escape, and goes on the second", async () => {
    await call();
    await type("@");
    expect(host.querySelector('[role="listbox"]')).not.toBeNull();
    await press("Escape");
    expect(host.querySelector('[role="listbox"]')).toBeNull();
    expect(shown()).toBe(true);
    await press("Escape");
    expect(shown()).toBe(false);
  });

  it("stays away after Escape over the same selection, and is back for another", async () => {
    await select("t1", "t2");
    await act(async () => field().focus());
    await press("Escape");
    expect(shown()).toBe(false);
    await select("t1", "t3");
    expect(shown()).toBe(true);
  });
});
