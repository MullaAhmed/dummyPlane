// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { chatStore } from "../chatStore";
import { emptyChat, type ChatState } from "../reducer";
import { shellStore } from "../roster";
import { emptyShell } from "../shell";
import { allChangesOfChat, pullsOfChat, restoreListOfChat, turnChangesOfChat } from "./chat";

vi.mock("@excalidraw/excalidraw", () => ({}));
const mocks = vi.hoisted(() => ({ sent: [] as [string, Record<string, unknown>][] }));
vi.mock("../link", () => ({
  engineLink: {
    connection: {
      call: async (tag: string, payload: Record<string, unknown>) => {
        mocks.sent.push([tag, payload]);
        return tag === "review.getDiffPreview" ? { sources: [{ kind: "working-tree", truncated: false, files: [] }] } : {};
      },
    },
  },
}));

const PAYLOAD = { agent: "claude", cwd: "C:/Work/example-project", engine: { threadId: "t1", model: "claude-sonnet-5-5" } } as unknown as TerminalPayload;
const link = (number: number) => ({ host: "github.com", repository: "example-org/example-project", number, url: `https://github.com/example-org/example-project/pull/${number}`, source: "manual", linkedAt: "", snapshot: null, stack: null });
const checkpoint = (id: string, appRunOrdinal: number | null, ordinalWithinScope: number) => ({ id, scopeId: "scope:name:root", runId: appRunOrdinal ? `run-${appRunOrdinal}` : null, appRunOrdinal, ordinalWithinScope, status: "ready", files: [] });
const asked = (run: number) => ({ type: "user_message", runId: `run-${run}`, messageId: `ask-${run}`, inputIntent: "turn_start" });

/** A chat of two turns, in the folder `worktreePath`. */
const chat = (worktreePath: string | null): ChatState => ({
  ...emptyChat,
  runs: Object.fromEntries([1, 2].map((ordinal) => [`run-${ordinal}`, { id: `run-${ordinal}`, ordinal, status: "completed", begun: true }])),
  records: {
    ...emptyChat.records,
    checkpoints: { c0: checkpoint("c0", null, 0), c1: checkpoint("c1", 1, 1), c2: checkpoint("c2", 2, 2) },
    items: { i1: asked(1), i2: asked(2) },
    thread: { id: "t1", projectId: "project-1", worktreePath, pullRequests: [link(1)] },
  },
});

beforeEach(() => {
  mocks.sent.length = 0;
  nodesStore.setState({ nodes: { n1: { workspaceId: "w1", kind: "terminal", payload: PAYLOAD } } });
  chatStore.setState({ chats: { n1: chat("D:/w") } });
});

afterEach(() => {
  nodesStore.setState({ nodes: {} });
  chatStore.setState({ chats: {} });
  shellStore.setState({ shell: emptyShell });
});

describe("part 7, by chat", () => {
  it("reads a turn's changes and all of them, up to the latest turn", async () => {
    await turnChangesOfChat("n1", 2, true);
    await allChangesOfChat("n1", false);
    expect(mocks.sent).toEqual([
      ["orchestration.getTurnDiff", { threadId: "t1", fromTurnCount: 1, toTurnCount: 2, ignoreWhitespace: true }],
      ["orchestration.getFullThreadDiff", { threadId: "t1", toTurnCount: 2, ignoreWhitespace: false }],
    ]);
  });

  it("lists what going back to a message would touch, from the point before it", async () => {
    await expect(restoreListOfChat("n1", "ask-2")).resolves.toMatchObject({ ok: true });
    expect(mocks.sent.map(([tag, payload]) => [tag, payload.fromTurnCount, payload.toTurnCount])).toEqual([
      ["orchestration.getFullThreadDiff", undefined, 1],
      ["orchestration.getTurnDiff", 1, 2],
      ["review.getDiffPreview", undefined, undefined],
    ]);
  });

  it("has no list for a message that cannot be gone back to, or a chat with no worktree of its own", async () => {
    await expect(restoreListOfChat("n1", "nothing")).resolves.toMatchObject({ ok: false, reason: "no-checkpoint" });
    chatStore.setState({ chats: { n1: chat(null) } });
    await expect(restoreListOfChat("n1", "ask-2")).resolves.toMatchObject({ ok: false, reason: "no-worktree" });
    expect(mocks.sent).toEqual([]);
  });

  it("shows the pull requests the engine's list says, else the open chat's own record", () => {
    expect(pullsOfChat("n1").list.map((pull) => pull.ref.number)).toEqual([1]);
    shellStore.setState({ shell: { ...emptyShell, records: { t1: { projectId: "project-1", pullRequests: [link(2)] } } } });
    expect(pullsOfChat("n1").list.map((pull) => pull.ref.number)).toEqual([2]);
  });
});
