// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@excalidraw/excalidraw", () => ({}));
// What the engine's upload is given: the bytes a chat's agent then reads.
const sent = vi.hoisted(() => ({ files: [] as { nodeId: string; file: File }[] }));
vi.mock("@/engine/chatFiles", () => ({ attachFile: (nodeId: string, file: File) => void sent.files.push({ nodeId, file }) }));
const chats = vi.hoisted(() => ({ start: vi.fn<() => Promise<string | null>>() }));
vi.mock("../list/useChatList", () => ({ startChat: chats.start }));

import { requestUi } from "@/commands/uiRequests";
import { chatStore } from "@/engine/chatStore";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore, type NodeRecord } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import { addToChat, chatsToAddTo, linesOf } from "./addToChat";
import { AddToChatMenu } from "./AddToChatMenu";
import { chatTerminalMessages } from "./messages";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const chat = (name: string, workspaceId = "w1"): NodeRecord => ({ workspaceId, kind: "terminal", payload: { agent: "claude", name, title: "", cwd: "C:/example-project", shell: "default", command: "", engine: { threadId: `t-${name}`, model: "m", launched: true } } as TerminalPayload });
const shell = (name: string): NodeRecord => ({ workspaceId: "w1", kind: "terminal", payload: { agent: "shell", name, title: "", cwd: "C:/example-project", shell: "default", command: "" } as TerminalPayload });

const known = (nodes: Record<string, NodeRecord>, closed: string[] = []) => ({ nodes, isClosed: (id: string) => closed.includes(id), workspaces: [{ id: "w1" }, { id: "w2" }], activeId: "w2" });

beforeEach(() => {
  sent.files = [];
  chats.start.mockReset();
  chatStore.setState({ links: {} });
});

describe("the chats a selection can go to", () => {
  it("are those with a card in this project, the canvas on screen first, never a closed, deleted or plain one", () => {
    chatStore.setState({ links: { gone: { state: "gone" } } });
    const nodes = { quill: chat("Quill"), wren: chat("Wren", "w2"), gone: chat("Gone"), shut: chat("Shut"), far: chat("Far", "another-project"), storm: shell("Storm") };
    expect(chatsToAddTo(known(nodes, ["shut"])).map(({ name }) => name)).toEqual(["Wren", "Quill"]);
  });
});

describe("what reaches the chat", () => {
  it("is the selection whole, however long, with fences, accents and empty lines in it", async () => {
    const text = ["PS C:\\example-project> pnpm vitest", "", "```ts", "é, ü, 界, ✓", "```", ...Array.from({ length: 5000 }, (_, i) => `line ${i} ${"x".repeat(80)}`), "  tests/total.test.ts:41:22  "].join("\r\n");
    addToChat("quill", text);
    const [{ nodeId, file }] = sent.files;
    expect(nodeId).toBe("quill");
    expect(await file.text()).toBe(text.replace(/\r\n/g, "\n"));
    expect(file.name).toBe("Terminal, 5,006 lines.txt".replace("5,006", String(linesOf(text))));
    expect(file.type).toBe("text/plain");
  });

  it("has a name of its own beside another of the same length", () => {
    expect([1, 2, 3].map((n) => chatTerminalMessages.file(12, n))).toEqual(["Terminal, 12 lines.txt", "Terminal 2, 12 lines.txt", "Terminal 3, 12 lines.txt"]);
    chatStore.setState({ files: { quill: [{ id: "f1", name: "Terminal, 1 line.txt", state: { status: "uploading", progress: 0 } }] } });
    addToChat("quill", "one");
    expect(sent.files.at(-1)!.file.name).toBe("Terminal 2, 1 line.txt");
    chatStore.setState({ files: {} });
  });

  it("counts lines as they are read, the last break aside", () => {
    expect(linesOf("one")).toBe(1);
    expect(linesOf("one\r\ntwo\r\n")).toBe(2);
    expect(linesOf("one\n\nthree")).toBe(3);
  });
});

describe("the menu", () => {
  let root: Root;
  let host: HTMLDivElement;
  beforeEach(async () => {
    nodesStore.setState({ nodes: { quill: chat("Quill"), wren: chat("Wren") } });
    workspacesStore.setState({ workspaces: [{ id: "w1", name: "One", kind: "canvas" }] as never, activeId: "w1" });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root.render(<AddToChatMenu />));
    await act(async () => requestUi({ kind: "addToChat", text: "AssertionError\n  at 41", at: { x: 10, y: 10 } }));
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    document.body.replaceChildren();
  });
  const row = (selector: string) => document.querySelector<HTMLElement>(selector)!;

  it("offers each chat, then a new one, and puts the selection in the message of the one picked", async () => {
    expect([...document.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent)).toEqual(["Quill", "Wren", "New chat"]);
    await act(async () => row('[data-add-to="wren"]').click());
    expect(sent.files.map(({ nodeId }) => nodeId)).toEqual(["wren"]);
    expect(await sent.files[0].file.text()).toBe("AssertionError\n  at 41");
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });

  it("puts it in a new chat once there is one, and nowhere when none could be made", async () => {
    chats.start.mockResolvedValueOnce("fresh");
    await act(async () => row("[data-add-to-new]").click());
    expect(sent.files.map(({ nodeId }) => nodeId)).toEqual(["fresh"]);
    chats.start.mockResolvedValueOnce(null);
    await act(async () => requestUi({ kind: "addToChat", text: "again", at: { x: 10, y: 10 } }));
    await act(async () => row("[data-add-to-new]").click());
    expect(sent.files).toHaveLength(1);
  });
});
