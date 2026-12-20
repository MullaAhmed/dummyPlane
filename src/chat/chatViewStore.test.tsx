// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { canvasStore } from "@/canvas/canvasStore";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { workspacesStore, type Workspace } from "@/store/workspaces";
import { chatViewStore, closeChatView, openChatView, shownChat, showOnCanvas } from "./chatViewStore";
import { ViewSwitch } from "./ViewSwitch";

const focusNode = vi.hoisted(() => vi.fn());
vi.mock("@/canvas/focusNode", () => ({ focusNode }));
vi.mock("@excalidraw/excalidraw", () => ({}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const payload = (chat: boolean): TerminalPayload => ({ title: "", name: "Quill", agent: "claude", cwd: "C:/api", shell: "default", command: "", ...(chat ? { engine: { threadId: "t", model: "m" } } : {}) });
const add = (id: string, chat = true, workspaceId = "w1") => nodesStore.getState().create(id, { workspaceId, kind: "terminal", payload: payload(chat) });
const select = (...selectedIds: string[]) => canvasStore.setState((s) => ({ view: { ...s.view, selectedIds } }));

let root: Root | undefined;

beforeEach(() => {
  mockIPC(() => undefined);
  nodesStore.setState({ nodes: {} });
  workspacesStore.setState({ activeId: "w1", workspaces: [{ id: "w1", kind: "canvas", name: "One" } as unknown as Workspace] });
  chatViewStore.setState({ open: false, nodeId: null, asked: 0 });
  select();
  focusNode.mockClear();
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
});

describe("the chat the view opens on", () => {
  it("is the one asked for, else the one selected on the canvas, else the last one shown, else the first", async () => {
    for (const id of ["a", "b", "c"]) await add(id);
    openChatView();
    expect(chatViewStore.getState()).toMatchObject({ open: true, nodeId: "a" });
    openChatView("b");
    closeChatView();
    openChatView();
    expect(chatViewStore.getState().nodeId).toBe("b");
    select("c");
    openChatView();
    expect(chatViewStore.getState().nodeId).toBe("c");
  });

  it("is never a terminal nor a chat of another workspace, and the view stays shut without one", async () => {
    await add("terminal", false);
    await add("elsewhere", true, "w2");
    select("terminal");
    openChatView("elsewhere");
    expect(chatViewStore.getState().open).toBe(false);
  });

  it("gives way to the first when it is gone", () => {
    expect(shownChat("gone", ["a", "b"])).toBe("a");
    expect(shownChat("gone", [])).toBeNull();
  });

  it("is found again on the canvas", async () => {
    await add("a");
    openChatView("a");
    showOnCanvas("a");
    expect(chatViewStore.getState().open).toBe(false);
    expect(focusNode).toHaveBeenCalledExactlyOnceWith("a");
  });
});

describe("the switch in the title bar", () => {
  async function draw() {
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root!.render(<ViewSwitch />));
    return host;
  }

  it("is not there without a chat: with nothing to show, Chat would be a dead end", async () => {
    await add("terminal", false);
    expect((await draw()).textContent).toBe("");
  });

  it("goes to the chat and back, and says which of the two is on screen", async () => {
    await add("a");
    const host = await draw();
    const [canvas, chat] = [...host.querySelectorAll("button")];
    expect([canvas, chat].map((each) => each.getAttribute("aria-pressed"))).toEqual(["true", "false"]);
    await act(async () => chat.click());
    expect([canvas, chat].map((each) => each.getAttribute("aria-pressed"))).toEqual(["false", "true"]);
    await act(async () => canvas.click());
    expect(chatViewStore.getState().open).toBe(false);
  });
});
