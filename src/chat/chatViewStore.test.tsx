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

const goToPlane = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock("@/notifications/go", () => ({ goToPlane }));
vi.mock("@excalidraw/excalidraw", () => ({}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const payload = (chat: boolean): TerminalPayload => ({ title: "", name: "Quill", agent: "claude", cwd: "C:/api", shell: "default", command: "", ...(chat ? { engine: { threadId: "t", model: "m" } } : {}) });
const add = (id: string, chat = true, workspaceId = "w1") => nodesStore.getState().create(id, { workspaceId, kind: "terminal", payload: payload(chat) });
const select = (...selectedIds: string[]) => canvasStore.setState((s) => ({ view: { ...s.view, selectedIds } }));

let root: Root | undefined;

beforeEach(() => {
  mockIPC(() => undefined);
  nodesStore.setState({ nodes: {} });
  workspacesStore.setState({ projectId: "p", activeId: "w1", workspaces: ["w1", "w2"].map((id) => ({ id, kind: "canvas", name: id }) as unknown as Workspace) });
  chatViewStore.setState({ open: false, nodeId: null, asked: 0 });
  select();
  goToPlane.mockClear();
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
});

/** The chat on screen, as the view reads it from what was asked. */
const onScreen = () => shownChat(chatViewStore.getState().nodeId, { ...nodesStore.getState(), ...workspacesStore.getState() });

describe("the chat the view opens on", () => {
  it("is the one asked for, else the one selected on the canvas, else the last one shown, else the first", async () => {
    for (const id of ["a", "b", "c"]) await add(id);
    openChatView();
    expect(onScreen()).toBe("a");
    openChatView("b");
    closeChatView();
    openChatView();
    expect(onScreen()).toBe("b");
    select("c");
    openChatView();
    expect(onScreen()).toBe("c");
  });

  it("may have its card on another canvas of the project, never on another project's", async () => {
    await add("here");
    await add("second", true, "w2");
    await add("elsewhere", true, "w9");
    openChatView("second");
    expect(onScreen()).toBe("second");
    openChatView("elsewhere");
    expect(onScreen()).toBe("here");
  });

  it("is never a terminal, and none when there is no chat: the view then shows its list alone", async () => {
    await add("terminal", false);
    select("terminal");
    openChatView();
    expect([chatViewStore.getState().open, onScreen()]).toEqual([true, null]);
  });

  it("is found again on the canvas", async () => {
    await add("a");
    openChatView("a");
    showOnCanvas("a");
    expect(chatViewStore.getState().open).toBe(false);
    expect(goToPlane).toHaveBeenCalledExactlyOnceWith({ projectId: "p", workspaceId: "w1", nodeId: "a" }, "Quill");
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

  it("is there without a chat, as the view starts one, and not over the code or the notes", async () => {
    expect((await draw()).textContent).toBe("CanvasChat");
    await act(async () => workspacesStore.setState({ workspaces: [{ id: "w1", kind: "code", name: "Code" } as unknown as Workspace] }));
    expect(document.querySelector("[data-view-switch]")).toBeNull();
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

describe("the chat view opened again with nothing asked for", () => {
  const again = () => {
    openChatView();
    return chatViewStore.getState().again;
  };

  it("goes back to its place, a card still selected from before notwithstanding", async () => {
    for (const id of ["a", "b"]) await add(id);
    select("a");
    openChatView();
    expect(chatViewStore.getState().again).toBe(false);
    closeChatView();
    expect(again()).toBe(true);
  });

  it("goes to the chat asked for, or selected on the canvas since", async () => {
    for (const id of ["a", "b"]) await add(id);
    openChatView("a");
    expect(chatViewStore.getState().again).toBe(false);
    closeChatView();
    select("b");
    expect(again()).toBe(false);
    expect(onScreen()).toBe("b");
  });
});
