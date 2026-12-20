// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { TooltipProvider } from "@/components/ui/tooltip";
import { chatStore, type ChatLink } from "@/engine/chatStore";
import { emptyChat } from "@/engine/reducer";
import { TerminalNode } from "@/nodes/terminal/TerminalNode";
import { nodesStore } from "@/store/nodes";
import { workspacesStore, type Workspace } from "@/store/workspaces";
import { ChatWorkspace } from "./ChatWorkspace";
import { chatViewStore } from "./chatViewStore";
import { chatMessages } from "./messages";

const engine = vi.hoisted(() => ({ send: vi.fn(() => Promise.resolve(true)) }));
vi.mock("@/engine/chatSession", async (original) => ({ ...(await original<object>()), openChat: vi.fn(), sendDraft: engine.send }));
vi.mock("@/notifications/go", () => ({ goToPlane: vi.fn() }));
vi.mock("@/engine/manage/live", async (original) => ({ ...(await original<object>()), watchChat: () => () => undefined }));
vi.mock("@excalidraw/excalidraw", () => ({}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The two places a chat is shown. */
const PLACES = [
  ["its card on the canvas", <TerminalNode nodeId="quill" />],
  ["the chat view", <ChatWorkspace nodeId="quill" />],
] as const;

let root: Root;
let host: HTMLDivElement;

beforeEach(async () => {
  mockIPC(() => undefined);
  engine.send.mockClear();
  chatStore.setState({ chats: {}, links: {}, drafts: {} });
  nodesStore.setState({ nodes: {} });
  workspacesStore.setState({ activeId: "w1", workspaces: [{ id: "w1", kind: "canvas", name: "One" } as unknown as Workspace] });
  chatViewStore.setState({ open: true, nodeId: "quill", asked: 0, list: false });
  await nodesStore.getState().create("quill", { workspaceId: "w1", kind: "terminal", payload: { title: "", name: "Quill", agent: "claude", cwd: "C:/example-project", shell: "default", command: "", engine: { threadId: "quill", model: "claude-haiku-4-5" } } });
  const said = { kind: "message" as const, id: "a1", role: "assistant" as const, text: "What was said before", streaming: false, run: 1, at: 0 };
  chatStore.getState().update("quill", () => ({ ...emptyChat, launched: true, entries: [said] }));
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

async function show(place: React.ReactNode, link: ChatLink) {
  chatStore.getState().setLink("quill", link);
  await act(async () => root.render(<TooltipProvider>{place}</TooltipProvider>));
}
const field = () => host.querySelector<HTMLTextAreaElement>("[data-chat-field]")!;
const sendButton = () => host.querySelector<HTMLButtonElement>(`button[aria-label="${chatMessages.field.send}"]`)!;
async function write(text: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field(), text);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const enter = () => act(async () => void field().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));

describe.each(PLACES)("a chat on %s", (_, place) => {
  it.each(["ready", "removed"] as const)("sends what is written, with Enter and with the button, when its link is %s", async (state) => {
    await show(place, { state });
    await write("Carry on");
    await enter();
    expect(engine.send).toHaveBeenCalledExactlyOnceWith("quill", undefined);
    expect(sendButton().disabled).toBe(false);
    await act(async () => sendButton().click());
    expect(engine.send).toHaveBeenCalledTimes(2);
  });

  it("keeps the conversation with the engine removed, and says what the next message does", async () => {
    await show(place, { state: "removed" });
    expect(host.textContent).toContain("What was said before");
    expect(host.textContent).toContain("The engine is removed. Your next message downloads it again.");
    expect(host.textContent).not.toContain("Reconnecting");
    expect(host.textContent).toContain("Engine removed");
    expect(field().disabled).toBe(false);
  });

  it("sends nothing while the engine is only being reached again", async () => {
    await show(place, { state: "reconnecting" });
    await write("Carry on");
    await enter();
    expect(engine.send).not.toHaveBeenCalled();
  });

  it("shows how far the engine is while it downloads again", async () => {
    await show(place, { state: "getting", step: "download", share: 0.4 });
    expect(host.textContent).toContain("Getting the engine");
    expect(host.textContent).toContain("40 %");
  });
});
