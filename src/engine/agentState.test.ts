import { beforeEach, describe, expect, it } from "vitest";
import raw from "./fixtures/thread-stream.json";
import { agentActivityStore } from "@/store/agentActivity";
import { terminalStatusStore } from "@/store/terminalStatus";
import { chatWord } from "@/chat/chatWord";
import { pillOf } from "@/nodes/terminal/pill";
import { approvalLine, chatAgentState, forgetChat, reflectChat, UNREACHED } from "./agentState";
import { applyItem, emptyChat, withStopAsked, activeRun, type ChatState } from "./reducer";

type Item = { sequence?: number; snapshotSequence?: number };
const STREAM = raw as unknown as Item[];
const upTo = (sequence: number): ChatState =>
  STREAM.filter((item) => (item.sequence ?? item.snapshotSequence ?? 0) <= sequence).reduce(applyItem, emptyChat);
const READY = { state: "ready" } as const;

describe("a chat read as any agent", () => {
  it("is neither running nor stopped while it connects, and unreached once the engine is missing, failed or lost", () => {
    expect(chatAgentState(undefined, emptyChat)).toEqual({ status: null, activity: null });
    expect(chatAgentState({ state: "connecting" }, emptyChat)).toEqual({ status: null, activity: null });
    expect(chatAgentState({ state: "missing", path: "C:/x" }, emptyChat)).toEqual(UNREACHED);
    expect(chatAgentState({ state: "error", message: "no answer" }, emptyChat)).toEqual(UNREACHED);
    // Deleted, it failed at nothing.
    expect(chatAgentState({ state: "gone" }, emptyChat)).toEqual({ status: "stopped", activity: null });
  });

  it("says one word with its card while the engine cannot be reached, whatever it reported before, and its own again after", () => {
    const listed = (report?: "done", asleep = false) => pillOf(terminalStatusStore.getState().statuses.c9, undefined, false, report, asleep);
    for (const link of [{ state: "error", message: "no answer" }, { state: "missing", path: "C:/x" }, { state: "getFailed", reason: "no room" }] as const) {
      reflectChat("c9", chatAgentState(link, emptyChat));
      const card = chatWord({ link, archived: false, phase: "idle", refusal: null, approvals: [], questions: [], secrets: [], blocked: null, asks: false, plan: null } as never);
      expect(listed()).toEqual(card);
      expect([listed("done"), listed("done", true), listed(undefined, true)]).toEqual([card, card, card]);
      reflectChat("c9", chatAgentState({ state: "gone" }, emptyChat));
      expect(listed().label).toBe("Stopped");
    }
    forgetChat("c9");
  });

  it("runs while linked: idle at rest, working while a run is under way or being stopped", () => {
    expect(chatAgentState(READY, emptyChat)).toEqual({ status: "running", activity: { activity: "idle" } });
    const running = upTo(139);
    expect(chatAgentState(READY, running).activity).toEqual({ activity: "working" });
    expect(chatAgentState(READY, withStopAsked(running, activeRun(running)!.id)).activity).toEqual({ activity: "working" });
    expect(chatAgentState(READY, STREAM.reduce(applyItem, emptyChat)).activity).toEqual({ activity: "idle" });
  });

  it("reads failed at rest on a turn that failed, or a first message that started nothing, until the next turn", () => {
    const runs = [{ id: "r1", ordinal: 1, status: "failed" }];
    const turnItems = [{ id: "n1", type: "system_notice", runId: "r1", ordinal: 1_000_002, status: "failed", message: "Overloaded" }];
    const failed = applyItem(emptyChat, { kind: "snapshot", snapshotSequence: 1, projection: { thread: { id: "t" }, runs, turnItems } });
    expect(chatAgentState(READY, failed).activity).toEqual({ activity: "idle", failed: "Overloaded" });
    expect(chatAgentState(READY, { ...emptyChat, errors: ["no such program"] }).activity).toEqual({ activity: "idle", failed: "no such program", unstarted: true });
    const again = applyItem(emptyChat, { kind: "snapshot", snapshotSequence: 1, projection: { thread: { id: "t" }, runs: [...runs, { id: "r2", ordinal: 2, status: "running" }], turnItems } });
    expect(chatAgentState(READY, again).activity).toEqual({ activity: "working" });
  });

  it("reads interrupted at rest on a turn that was cut off, until the next turn", () => {
    const cut = (status: string) => applyItem(emptyChat, { kind: "snapshot", snapshotSequence: 1, projection: { thread: { id: "t" }, runs: [{ id: "r1", ordinal: 1, status, startedAt: "2026-12-25T10:00:00Z" }], turnItems: [] } });
    for (const status of ["interrupted", "cancelled"]) expect(chatAgentState(READY, cut(status)).activity).toEqual({ activity: "idle", interrupted: true });
    agentActivityStore.setState({ activities: {} });
    reflectChat("cut", chatAgentState(READY, cut("completed")), 1);
    reflectChat("cut", chatAgentState(READY, cut("interrupted")), 2);
    expect(agentActivityStore.getState().activities.cut).toMatchObject({ activity: "idle", interrupted: true });
    reflectChat("cut", chatAgentState(READY, cut("completed")), 3);
    expect(agentActivityStore.getState().activities.cut.interrupted).toBeUndefined();
    forgetChat("cut");
  });

  it("keeps its last state while the engine is being reached again", () => {
    const running = upTo(139);
    expect(chatAgentState({ state: "reconnecting" }, running)).toEqual(chatAgentState(READY, running));
  });

  it("waits while an approval is pending, saying what it asks", () => {
    expect(chatAgentState(READY, upTo(42)).activity).toEqual({ activity: "waiting", message: "Wants to change a file: hello.txt" });
    expect(chatAgentState(READY, upTo(58)).activity?.message).toMatch(/^Wants to run a command: mcp__dummyplane__move_board_card/);
    expect(chatAgentState(READY, upTo(43)).activity).toEqual({ activity: "working" });
  });

  it("waits on a question and on a secret too, and only on what the person can answer", () => {
    const base = { kind: "snapshot", snapshotSequence: 1 };
    const runs = [{ id: "r1", ordinal: 1, status: "running" }];
    const live = { responseCapability: { type: "live" } };
    const state = (projection: object) => chatAgentState(READY, applyItem(emptyChat, { ...base, projection: { thread: { id: "t" }, runs, ...projection } })).activity;
    const question = { id: "i1", type: "user_input_request", requestId: "q1", runId: "r1", ordinal: 1_000_002, questions: [{ id: "a", header: "Next", question: "Which folder?", options: [] }] };
    expect(state({ runtimeRequests: [{ id: "q1", kind: "user_input", status: "pending", ...live }], turnItems: [question] })).toEqual({ activity: "waiting", message: "Has a question: Which folder?" });
    const secret = { id: "s1", type: "secret_request", runId: "r1", ordinal: 1_000_003, label: "Deploy key", reason: "", secretStatus: "pending" };
    expect(state({ turnItems: [secret] })).toEqual({ activity: "waiting", message: "Asks for a secret: Deploy key" });
    expect(state({ turnItems: [{ ...secret, secretStatus: "saved" }] })).toEqual({ activity: "working" });
    // Its process is gone: there is no card to answer, so nothing to wait for.
    expect(state({ runtimeRequests: [{ id: "x", kind: "command", status: "pending", responseCapability: { type: "not_resumable" } }] })).toEqual({ activity: "working" });
  });

  it("names a request without words by its kind alone", () => {
    expect(approvalLine({ id: "r", kind: "file-change", status: "pending" })).toBe("Wants to change a file");
    expect(approvalLine({ id: "r", kind: "other", status: "pending", prompt: "line one\nline two" })).toBe("Wants your approval: line one …");
  });

  it("says that a long request goes on: cut at a word, with dots, and one of several lines too", () => {
    const asks = (prompt: string) => approvalLine({ id: "r", kind: "command", status: "pending", prompt }).replace(/^[^:]*: /, "");
    const long = `npm run ${"build --workspace packages/client ".repeat(9)}`.trim();
    expect(asks(long).length).toBeLessThanOrEqual(160);
    expect(asks(long)).toMatch(/…$/);
    expect(long.startsWith(asks(long).slice(0, -1))).toBe(true);
    expect(long[asks(long).length - 1]).toBe(" ");
    expect(asks("rm -rf build\nrm -rf dist")).toBe("rm -rf build …");
    // Whole, it says so by having none.
    expect(asks("git push\n")).toBe("git push");
  });
});

describe("reflectChat", () => {
  beforeEach(() => {
    forgetChat("c1");
    terminalStatusStore.getState().remove("c1");
    agentActivityStore.getState().remove("c1");
  });

  it("writes the status and the activity the terminals' stores hold, only when they change", () => {
    reflectChat("c1", { status: "running", activity: { activity: "idle" } }, 1000);
    expect(terminalStatusStore.getState().statuses.c1).toEqual({ state: "running" });
    expect(agentActivityStore.getState().activities.c1).toEqual(expect.objectContaining({ activity: "idle", since: 1000 }));
    reflectChat("c1", { status: "running", activity: { activity: "idle" } }, 2000);
    expect(agentActivityStore.getState().activities.c1?.since).toBe(1000);
    reflectChat("c1", { status: "running", activity: { activity: "working" } }, 3000);
    expect(agentActivityStore.getState().activities.c1).toEqual(expect.objectContaining({ activity: "working", since: 3000 }));
  });

  it("keeps a wait's place when its question changes, as a new question does in any agent", () => {
    reflectChat("c1", { status: "running", activity: { activity: "waiting", message: "first" } }, 1000);
    reflectChat("c1", { status: "running", activity: { activity: "waiting", message: "second" } }, 5000);
    expect(agentActivityStore.getState().activities.c1).toEqual(expect.objectContaining({ activity: "waiting", message: "second", since: 1000 }));
  });

  it("reads stopped and drops its activity once the link is lost, and forgets it when closed", () => {
    reflectChat("c1", { status: "running", activity: { activity: "working" } }, 1000);
    reflectChat("c1", { status: "stopped", activity: null }, 2000);
    expect(terminalStatusStore.getState().statuses.c1).toEqual({ state: "stopped" });
    expect(agentActivityStore.getState().activities.c1).toBeUndefined();
    reflectChat("c1", { status: "running", activity: { activity: "idle" } }, 3000);
    forgetChat("c1");
    expect(agentActivityStore.getState().activities.c1).toBeUndefined();
  });

  it("leaves the status alone while the chat connects", () => {
    reflectChat("c1", { status: null, activity: null });
    expect(terminalStatusStore.getState().statuses.c1).toBeUndefined();
  });
});
