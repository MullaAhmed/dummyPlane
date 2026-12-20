// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { chatStore } from "@/engine/chatStore";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { workspacesStore, type Workspace } from "@/store/workspaces";
import { chatViewStore, openChatView, useChatOnScreen } from "./chatViewStore";
import { ChatWorkspace } from "./ChatWorkspace";

vi.mock("@/canvas/focusNode", () => ({ focusNode: vi.fn() }));
vi.mock("@/engine/chatSession", async (original) => ({ ...(await original<object>()), openChat: vi.fn() }));
vi.mock("@excalidraw/excalidraw", () => ({}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const payload = (name: string, chat: boolean): TerminalPayload => ({ title: "", name, agent: "claude", cwd: "C:/api", shell: "default", command: "", ...(chat ? { engine: { threadId: name, model: "claude-sonnet-5-5" } } : {}) });
const add = (id: string, chat = true) => nodesStore.getState().create(id, { workspaceId: "w1", kind: "terminal", payload: payload(id, chat) });

/** The window as ProjectView lays it: the canvas's cards under the chat view. */
function Window() {
  const nodeId = useChatOnScreen();
  return (
    <>
      <div data-canvas-view="">
        {["quill", "storm", "terminal"].map((id) => (
          <div key={id} data-terminal={id}>
            <textarea id={`card-${id}`} />
          </div>
        ))}
      </div>
      {nodeId !== null && <ChatWorkspace nodeId={nodeId} />}
    </>
  );
}

let root: Root;

beforeEach(async () => {
  mockIPC(() => undefined);
  nodesStore.setState({ nodes: {} });
  workspacesStore.setState({ activeId: "w1", workspaces: [{ id: "w1", kind: "canvas", name: "One" } as unknown as Workspace] });
  chatViewStore.setState({ open: false, nodeId: null, asked: 0 });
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

  it("gives way to the canvas when no chat is left", async () => {
    await act(async () => openChatView("quill"));
    await act(async () => nodesStore.setState({ nodes: {} }));
    expect(view()).toBeNull();
  });
});
