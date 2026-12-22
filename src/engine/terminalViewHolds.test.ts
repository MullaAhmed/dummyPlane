// @vitest-environment happy-dom
/** A chat in terminal view keeps its thread: every lookup by thread finds its card, and nothing else runs it. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import type { TerminalPayload } from "@/nodes/types";

vi.mock("@excalidraw/excalidraw", () => ({ newElementWith: (e: { version: number }, fields: object) => ({ ...e, ...fields, version: e.version + 1 }) }));
vi.mock("@/canvas/sceneCache", () => ({ loadScene: vi.fn(() => Promise.resolve()) }));

import { nodesStore } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import { chatOfThread } from "./continueAsChat";
import { inTerminalView, nodeOfThread, threadOfPayload } from "./nodes";
import { cardOfThread } from "./openThread";

const base: TerminalPayload = { title: "Bruce", name: "Bruce", agent: "claude", cwd: "C:/code/example-project", shell: "pwsh", command: "" };
const aside: TerminalPayload = { ...base, sessionId: "s1", underChat: true, permission: "ask", chatAside: { threadId: "t-aside", model: "m", sessionId: "s1" } };
const chat: TerminalPayload = { ...base, name: "Robin", engine: { threadId: "t-chat", model: "m" } };

beforeEach(async () => {
  mockIPC(() => undefined);
  nodesStore.getState().forgetWorkspace("w1");
  nodesStore.setState({ nodes: {} });
  workspacesStore.setState({ workspaces: [{ id: "w1", kind: "canvas" } as never] });
  await nodesStore.getState().create("bruce", { workspaceId: "w1", kind: "terminal", payload: aside });
  await nodesStore.getState().create("robin", { workspaceId: "w1", kind: "terminal", payload: chat });
});

describe("a chat in terminal view's thread", () => {
  it("is its node's, for every lookup by thread", async () => {
    expect(threadOfPayload(aside)).toBe("t-aside");
    expect(threadOfPayload(chat)).toBe("t-chat");
    expect(threadOfPayload(base)).toBeUndefined();
    expect(nodeOfThread("t-aside")).toBe("bruce");
    expect(chatOfThread("t-aside")).toBe("bruce");
    // A list that opens it shows this card: never a second one on its thread.
    expect(await cardOfThread("t-aside")).toEqual({ nodeId: "bruce", workspaceId: "w1" });
  });

  it("is held, and a chat's is not", () => {
    expect(inTerminalView("t-aside")).toBe(true);
    expect(inTerminalView("t-chat")).toBe(false);
  });

  it("is let go once its node is closed", () => {
    nodesStore.getState().close("bruce");
    expect(inTerminalView("t-aside")).toBe(false);
    expect(nodeOfThread("t-aside")).toBeUndefined();
  });
});
