// @vitest-environment happy-dom
/** answer_dialog and run_command in a sub-agent that is a chat: the terminal's limits, answered to the engine. */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { chatStore } from "@/engine/chatStore";
import { emptyChat, type Raw } from "@/engine/reducer";
import { GUARD_MARKER } from "@/agents/dialogScreen";
import { threadCommand } from "@/engine/threadCommand";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspacesStore } from "@/store/workspaces";
import { deciderTool } from "./deciderTools";
import { subAgentTool } from "./subAgentTools";

vi.mock("sonner", () => ({ toast: vi.fn() }));
vi.mock("@/app/log", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/app/log")>()), logInfo: vi.fn() }));
vi.mock("@/engine/threadCommand", () => ({ threadCommand: vi.fn(() => Promise.resolve()) }));
vi.mock("@/agents/talkWires", () => ({ talk: vi.fn() }));
vi.mock("@excalidraw/excalidraw", () => ({}));

const terminal = (name: string, extra: Record<string, unknown> = {}) => ({ title: name, name, agent: "claude" as const, cwd: "C:/code", shell: "default" as const, command: "", ...extra });

/** Loki's chat waits for leave to run `prompt`. */
function waits(prompt: string, extra: Raw = {}) {
  const requests = { r1: { id: "r1", kind: "command", status: "pending", responseCapability: { type: "live" } } };
  const items = { i1: { type: "approval_request", requestId: "r1", prompt, ...extra } };
  chatStore.setState({ links: { loki: { state: "ready" } } as never, chats: { loki: { ...emptyChat, launched: true, records: { ...emptyChat.records, requests, items } } } });
  agentActivityStore.setState({ activities: { loki: { activity: "waiting", since: 1 } } });
}

const answer = async (args: Record<string, unknown> = {}) => {
  const result = await subAgentTool("thor", "answer_dialog", { agent: "Loki", ...args })!;
  return { text: result.content[0].text, isError: result.isError };
};
const answered = () => vi.mocked(threadCommand).mock.calls.map(([, what]) => what);

beforeAll(async () => {
  mockIPC(() => undefined);
  workspacesStore.setState({ activeId: "w1" });
  const create = (id: string, payload: object) => nodesStore.getState().create(id, { workspaceId: "w1", kind: "terminal", payload } as never);
  await create("thor", terminal("Thor"));
  await create("loki", terminal("Loki", { spawnedBy: "thor", autonomous: true, engine: { threadId: "t-loki", model: "m" } }));
  await create("fury", terminal("Fury", { decider: true }));
});

beforeEach(() => {
  terminalStatusStore.getState().set("loki", { state: "running" });
  chatStore.setState({ drafts: {} });
  vi.mocked(threadCommand).mockClear();
});

describe("a parent and a chat of its own", () => {
  it("reads what the chat waits on, and answers it this once", async () => {
    waits("cargo test");
    const read = await answer();
    expect(read.text).toContain("cargo test");
    expect(await answer({ option: "Yes", dialog: "another" })).toMatchObject({ isError: true });
    expect(answered()).toEqual([]);
    expect((await answer({ option: "Yes", dialog: "r1" })).isError).toBeUndefined();
    expect(answered()).toEqual([{ type: "runtime-request.respond", requestId: "r1", decision: "accept" }]);
  });

  it("may only say no to the delete guard's prompt, and to words it cannot read whole", async () => {
    waits("rm -rf C:/x", { reason: `${GUARD_MARKER} outside` });
    expect((await answer({ option: "Yes", dialog: "r1" })).isError).toBe(true);
    waits("echo a‮b");
    expect((await answer({ option: "Yes", dialog: "r1" })).isError).toBe(true);
    expect(answered()).toEqual([]);
    expect((await answer({ option: "No", dialog: "r1" })).isError).toBeUndefined();
    expect(answered()).toEqual([{ type: "runtime-request.respond", requestId: "r1", decision: "decline" }]);
  });

  it("leaves it to a user who is typing in the chat", async () => {
    waits("cargo test");
    chatStore.setState({ drafts: { loki: "wait" } });
    expect((await answer({ option: "Yes", dialog: "r1" })).isError).toBe(true);
    expect(answered()).toEqual([]);
  });

  it("is read by the Decider, which may not say yes to what reaches outside", async () => {
    waits("git push origin main");
    const read = await deciderTool("fury", "read_agent", { agent: "Loki" });
    expect(read.content[0].text).toContain("Waiting for permission, command: git push origin main");
    const result = await deciderTool("fury", "answer_dialog", { agent: "Loki", option: "Yes", dialog: "r1" });
    expect(result.isError).toBe(true);
    expect(answered()).toEqual([]);
  });

  it("sends /compact and /clear as messages to a chat that is free, once it has a conversation", async () => {
    const command = async (line: string) => (await subAgentTool("thor", "run_command", { agent: "Loki", command: line })!);
    waits("cargo test");
    expect((await command("/compact")).isError).toBe(true);
    agentActivityStore.setState({ activities: {} });
    expect((await command("/compact")).content[0].text).toContain("has not started");
    const engine = { threadId: "t-loki", model: "m", launched: true as const };
    nodesStore.getState().update("loki", { engine });
    chatStore.setState({ links: { loki: { state: "ready" } } as never, chats: { loki: { ...emptyChat, launched: true } } });
    expect((await command("/compact keep the plan")).isError).toBeUndefined();
    expect((await command("/clear")).content[0].text).toContain("still shows it");
    expect(answered().map((one) => (one as { text?: string }).text)).toEqual(["/compact keep the plan", "/clear"]);
  });
});
