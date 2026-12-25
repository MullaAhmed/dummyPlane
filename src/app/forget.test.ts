// @vitest-environment happy-dom
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { afterEach, expect, it, vi } from "vitest";
import { FakeConnection } from "@/engine/ported/fakeConnection";
import { superviseEngine, type EngineSupervisor } from "@/engine/supervisor";
import { chatStore } from "@/engine/chatStore";
import { nodesStore, type NodeRecord } from "@/store/nodes";
import { canvasAgentsStore, knownNodes } from "@/agents/canvasAgents";
import { forgetWorkspaces } from "./forget";

const mocks = vi.hoisted(() => ({ link: null as unknown }));
vi.mock("@/engine/link", () => ({
  get engineLink() {
    return mocks.link;
  },
}));
vi.mock("@excalidraw/excalidraw", () => ({}));

const chat = (workspaceId: string, threadId: string) =>
  ({ workspaceId, kind: "terminal", payload: { name: "Quill", title: "", cwd: "C:/Work/example-project", agent: "claude", command: "", shell: "default", engine: { threadId, model: "claude-sonnet-5-6", launched: true } } }) as unknown as NodeRecord;

afterEach(() => {
  (mocks.link as EngineSupervisor).release();
  nodesStore.setState({ nodes: {} });
  clearMocks();
});

it("stops the chats of a deleted workspace, and no other", async () => {
  const commands: string[] = [];
  mockIPC((command, args) => void commands.push(`${command} ${(args as { nodeId?: string }).nodeId ?? ""}`.trim()));
  const connection = new FakeConnection();
  const call = vi.spyOn(connection, "call");
  const link = superviseEngine({ connect: () => Promise.resolve(connection), probe: () => Promise.resolve(), isBlocked: () => false });
  mocks.link = link;
  link.want();
  await vi.waitFor(() => expect(link.connection).toBe(connection));
  nodesStore.setState({ nodes: { a: chat("w1", "t-a"), b: chat("w2", "t-b") } });

  chatStore.getState().setDraft("a", "typed in a deleted workspace");
  chatStore.getState().setDraft("b", "typed elsewhere");

  forgetWorkspaces(["w1"]);

  // No Undo brings the card back: its words go, the others stay.
  expect(chatStore.getState().drafts).toEqual({ b: "typed elsewhere" });
  const told = () => (call.mock.calls as unknown as [string, { type?: string; threadId?: string }][]).filter(([, command]) => command.type === "thread.stop").map(([, command]) => command.threadId);
  await vi.waitFor(() => expect(told()).toEqual(["t-a"]));
  expect(commands).toContain("engine_unbind_chat a");
  expect(commands).not.toContain("engine_unbind_chat b");
  expect(Object.keys(nodesStore.getState().nodes)).toEqual(["b"]);
});

it("keeps what was written in the chats of a closed canvas, and closes their browser tabs", async () => {
  mockIPC(() => undefined);
  const connection = new FakeConnection();
  const call = vi.spyOn(connection, "call");
  const link = superviseEngine({ connect: () => Promise.resolve(connection), probe: () => Promise.resolve(), isBlocked: () => false });
  mocks.link = link;
  link.want();
  await vi.waitFor(() => expect(link.connection).toBe(connection));
  nodesStore.setState({ nodes: { c: chat("w1", "t-c") } });
  chatStore.getState().setDraft("c", "not sent yet");

  // Their rows, read for the roster before the canvas was: no agent is left to follow at any moment of the closing.
  canvasAgentsStore.setState({ byProject: { p: { c: chat("w1", "t-c"), d: chat("w2", "t-d") } } });
  const seen: string[][] = [];
  const stop = nodesStore.subscribe((state) => void (Object.keys(state.nodes).length === 0 && seen.push(Object.keys(knownNodes()))));
  forgetWorkspaces(["w1"], { kept: true });
  stop();
  expect(seen.length).toBeGreaterThan(0);
  expect(seen.every((ids) => !ids.includes("c"))).toBe(true);
  canvasAgentsStore.setState({ byProject: {} });

  expect(chatStore.getState().drafts.c).toBe("not sent yet");
  expect(nodesStore.getState().nodes).toEqual({});
  expect((call.mock.calls as unknown as [string, unknown][]).some(([tag, payload]) => tag === "preview.list" && (payload as { threadId?: string }).threadId === "t-c")).toBe(true);
});
