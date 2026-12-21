// @vitest-environment happy-dom
/** What of an autonomous chat's waits reaches the Decider: as a terminal's, read from the engine. */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { chatStore } from "@/engine/chatStore";
import { emptyChat, type ChatState, type Raw } from "@/engine/reducer";
import { GUARD_MARKER } from "@/agents/dialogScreen";
import { agentActivityStore, type AgentActivity } from "@/store/agentActivity";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspacesStore } from "@/store/workspaces";
import { handOver } from "./decider";
import { DIALOG_SETTLE_MS, installAutonomy, resetDispatch, TURN_SETTLE_MS } from "./dispatch";

vi.mock("@/autonomy/decider", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/autonomy/decider")>()), handOver: vi.fn() }));
vi.mock("@/nodes/terminal/registry", () => ({
  freshText: vi.fn(() => ""),
  terminalText: vi.fn(() => ""),
  typedAgo: vi.fn(() => Infinity),
  touchedAgo: vi.fn(() => Infinity),
  quietFor: vi.fn(() => Infinity),
  relaunchTerminal: vi.fn(() => Promise.resolve()),
  isLiveInRust: vi.fn(() => false),
}));
vi.mock("@excalidraw/excalidraw", () => ({}));

let clock = 0;
let off = () => {};
const become = (activity: AgentActivity["activity"]) => agentActivityStore.setState({ activities: { thor: { activity, since: ++clock } } });
const chat = (more: Partial<ChatState>) => chatStore.setState({ links: { thor: { state: "ready" } } as never, chats: { thor: { ...emptyChat, launched: true, ...more } } });

/** The chat works, then waits for leave to run `prompt`. */
async function waitsOn(prompt: string, extra: Raw = {}) {
  const requests = { r1: { id: "r1", kind: "command", status: "pending", responseCapability: { type: "live" } } };
  const items = { i1: { type: "approval_request", requestId: "r1", prompt, ...extra } };
  chat({ records: { ...emptyChat.records, requests, items } });
  become("working");
  become("waiting");
  await vi.advanceTimersByTimeAsync(DIALOG_SETTLE_MS);
}

beforeAll(async () => {
  mockIPC(() => undefined);
  workspacesStore.setState({ activeId: "w1" });
  await nodesStore.getState().create("thor", {
    workspaceId: "w1",
    kind: "terminal",
    payload: { title: "Thor", name: "Thor", agent: "claude", cwd: "C:/code", shell: "default", command: "", autonomous: true, engine: { threadId: "t-thor", model: "m" } },
  } as never);
});

beforeEach(() => {
  vi.useFakeTimers();
  agentActivityStore.setState({ activities: {}, under: {} });
  terminalStatusStore.getState().set("thor", { state: "running" });
  vi.mocked(handOver).mockClear();
  off = installAutonomy();
});

afterEach(() => {
  off();
  resetDispatch();
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe("an autonomous chat", () => {
  it("hands its approval to the Decider", async () => {
    await waitsOn("cargo test");
    expect(vi.mocked(handOver).mock.calls.map(([id]) => id)).toEqual(["thor"]);
  });

  it("keeps the delete guard's prompt and words not all there for the user", async () => {
    await waitsOn("rm -rf C:/x", { reason: `${GUARD_MARKER} outside` });
    become("working");
    await waitsOn("echo a‮b");
    expect(handOver).not.toHaveBeenCalled();
  });

  it("keeps a request the engine shortened for the user, as the rest of it cannot be read", async () => {
    await waitsOn(`mcp__notes__save: ${"x".repeat(500)}...`);
    expect(handOver).not.toHaveBeenCalled();
  });

  it("hands over a question its last reply ends on", async () => {
    chat({ entries: [{ kind: "message", id: "a", role: "assistant", text: "The column is added.\n\nShould I run the migration now?" }] as ChatState["entries"] });
    become("working");
    become("idle");
    await vi.advanceTimersByTimeAsync(TURN_SETTLE_MS);
    expect(vi.mocked(handOver).mock.calls[0]?.[1]).toContain("run the migration");
  });

  it("hands an unanswered question over again after a dummyPlane line's turn, not after the user's own message", async () => {
    const asks = { kind: "message", id: "a", role: "assistant", text: "Should I run the migration now?" };
    const turn = async (...entries: object[]) => {
      chat({ entries: entries as ChatState["entries"] });
      become("working");
      become("idle");
      await vi.advanceTimersByTimeAsync(TURN_SETTLE_MS);
    };
    await turn(asks);
    const line = { kind: "message", id: "l", role: "user", text: "[dummyPlane] Message from Loki: done." };
    const noted = { kind: "message", id: "b", role: "assistant", text: "Noted." };
    await turn(asks, line, noted);
    expect(handOver).toHaveBeenCalledTimes(2);
    expect(vi.mocked(handOver).mock.calls[1][1]).toContain("took another turn since it asked");

    await turn(asks, line, noted, { kind: "message", id: "u", role: "user", text: "Not yet." }, { ...noted, id: "c" });
    expect(handOver).toHaveBeenCalledTimes(2);
  });
});
