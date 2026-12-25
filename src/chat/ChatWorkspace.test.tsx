// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { agentsPanelStore } from "@/agents/agentsPanelState";
import { chatStore } from "@/engine/chatStore";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { workspacesStore, type Workspace } from "@/store/workspaces";
import { besideStore } from "./beside/besideStore";
import { chatViewStore, openChatView, useChatOnScreen } from "./chatViewStore";
import { ChatWorkspace } from "./ChatWorkspace";
import { hintOf } from "@/shell/hintOf.testing";

const watched = vi.hoisted(() => ({ seen: [] as string[], stopped: [] as string[] }));
vi.mock("@/notifications/go", () => ({ goToPlane: vi.fn() }));
vi.mock("@/engine/manage/live", async (original) => ({
  ...(await original<object>()),
  watchChat: (threadId: string) => {
    watched.seen.push(threadId);
    return () => void watched.stopped.push(threadId);
  },
}));
vi.mock("@/engine/chatSession", async (original) => ({ ...(await original<object>()), openChat: vi.fn() }));
vi.mock("@excalidraw/excalidraw", () => ({}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const payload = (name: string, chat: boolean): TerminalPayload => ({ title: "", name, agent: "claude", cwd: "C:/api", shell: "default", command: "", ...(chat ? { engine: { threadId: name, model: "claude-sonnet-5-6" } } : {}) });
const add = (id: string, chat = true) => nodesStore.getState().create(id, { workspaceId: "w1", kind: "terminal", payload: payload(id, chat) });

/** The window as ProjectView lays it: the canvas's cards under the chat view. */
function Window() {
  const chat = useChatOnScreen();
  return (
    <>
      <div data-canvas-view="">
        {["quill", "storm", "terminal"].map((id) => (
          <div key={id} data-terminal={id}>
            <textarea id={`card-${id}`} />
          </div>
        ))}
      </div>
      {chat.open && <ChatWorkspace nodeId={chat.nodeId} />}
    </>
  );
}

let root: Root;

beforeEach(async () => {
  mockIPC(() => undefined);
  nodesStore.setState({ nodes: {} });
  workspacesStore.setState({ activeId: "w1", workspaces: [{ id: "w1", kind: "canvas", name: "One" } as unknown as Workspace] });
  chatViewStore.setState({ open: false, nodeId: null, asked: 0, list: true });
  agentsPanelStore.setState({ open: false, held: false });
  watched.seen = [];
  watched.stopped = [];
  for (const id of ["quill", "storm"]) {
    await add(id);
    chatStore.getState().setLink(id, { state: "ready" });
  }
  await add("terminal", false);
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<Window />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

const view = () => document.querySelector<HTMLElement>("[data-chat-view]");
const list = () => document.querySelector("[data-chat-list]");

it("names in its head the worktree the chat works in, in its folder's place", async () => {
  mockIPC((command, args) => {
    if (command !== "git_worktree") return undefined;
    const path = (args as { path: string }).path;
    return path === "C:/api" ? { root: path, branch: "main", linked: false } : { root: path, branch: "fix/auth", linked: true };
  });
  await act(async () => openChatView("quill"));
  const place = () => view()!.querySelector("header :is([title*='C:/'], [data-worktree])")!;
  expect(place().textContent).toBe("C:/api");
  await act(async () => nodesStore.getState().update("quill", { worksIn: { folder: "C:/api.worktrees/auth" } }));
  expect(place().textContent).toBe("Worktree auth (fix/auth)");
  expect(await hintOf(place())).toBe("Worktree C:/api.worktrees/auth · branch fix/auth");
});

const goTo = (id: string) => act(async () => document.querySelector<HTMLElement>(`#card-${id}`)!.focus());

describe("the chat view over the canvas", () => {
  it("takes the keyboard when it opens, and again when its chat is asked for", async () => {
    await act(async () => openChatView("quill"));
    const field = view()!.querySelector("textarea");
    expect(document.activeElement).toBe(field);
    field!.blur();
    await act(async () => openChatView("quill"));
    expect(document.activeElement).toBe(field);
  });

  it("shows the chat that is gone to, and takes the keyboard from its unseen card", async () => {
    await act(async () => openChatView("quill"));
    await goTo("storm");
    expect(view()!.getAttribute("aria-label")).toBe("storm");
    expect(document.activeElement).toBe(view()!.querySelector("textarea"));
  });

  it("gives way to the canvas when a terminal is gone to, which keeps the keyboard", async () => {
    await act(async () => openChatView("quill"));
    await goTo("terminal");
    expect(view()).toBeNull();
    expect(document.activeElement?.id).toBe("card-terminal");
  });

  it("stays when no chat is left, with its list and a way to start one", async () => {
    await act(async () => openChatView("quill"));
    await act(async () => nodesStore.setState({ nodes: {} }));
    expect(view()!.textContent).toContain("Pick a chat, or start a new one");
    expect(list()).not.toBeNull();
  });

  it("keeps its list at the left beside the Agents panel, and puts it away and back alone", async () => {
    await act(async () => openChatView("quill"));
    await act(async () => agentsPanelStore.setState({ open: true }));
    expect(list()).not.toBeNull();
    // The list comes first: at the left of the chat.
    expect(list()!.compareDocumentPosition(view()!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await act(async () => list()!.querySelector<HTMLElement>('header [aria-label="Hide the chats"]')!.click());
    expect([list() === null, agentsPanelStore.getState().open]).toEqual([true, true]);
    await act(async () => view()!.querySelector<HTMLElement>('[aria-label="Show the chats"]')!.click());
    expect([list() !== null, agentsPanelStore.getState().open]).toEqual([true, true]);
  });

  it("puts its list away and back on Ctrl+B, but not from a terminal", async () => {
    await act(async () => openChatView("quill"));
    const ctrlB = (from: Element) => act(async () => void from.dispatchEvent(new KeyboardEvent("keydown", { key: "b", ctrlKey: true, bubbles: true, cancelable: true })));
    await ctrlB(view()!.querySelector("textarea")!);
    expect(list()).toBeNull();
    // The way back stands first in the chat's head, at the edge where the list was.
    expect(view()!.querySelector("header")!.firstElementChild!.getAttribute("aria-label")).toBe("Show the chats");
    await ctrlB(view()!.querySelector("textarea")!);
    expect(list()).not.toBeNull();
    const terminal = document.createElement("div");
    terminal.className = "xterm";
    view()!.append(terminal);
    await ctrlB(terminal);
    expect(list()).not.toBeNull();
  });

  it("puts its list aside while a pane beside the chat would leave no room for the conversation, unless it is asked for", async () => {
    const width = window.innerWidth;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1100 });
    try {
      await act(async () => openChatView("quill"));
      await act(async () => window.dispatchEvent(new Event("resize")));
      expect(list()).not.toBeNull();
      await act(async () => besideStore.setState({ pane: "changes", turn: null }));
      expect(list()).toBeNull();
      await act(async () => view()!.querySelector<HTMLElement>('[aria-label="Show the chats"]')!.click());
      expect(list()).not.toBeNull();
      await act(async () => besideStore.setState({ pane: null }));
      expect(list()).not.toBeNull();
    } finally {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
      await act(async () => besideStore.setState({ pane: null }));
    }
  });

  it("marks the chat on screen as seen, until another one takes its place", async () => {
    await act(async () => openChatView("quill"));
    await goTo("storm");
    expect(watched).toEqual({ seen: ["quill", "storm"], stopped: ["quill"] });
    await act(async () => chatViewStore.setState({ open: false }));
    expect(watched.stopped).toEqual(["quill", "storm"]);
  });
});
