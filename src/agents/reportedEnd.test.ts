// @vitest-environment happy-dom
import { mockIPC } from "@tauri-apps/api/mocks";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { subagentSettingsStore } from "@/app/subagentSettings";
import { chatViewStore } from "@/chat/chatViewStore";
import { chatStore } from "@/engine/chatStore";
import { endAgent } from "@/engine/endAgent";
import { emptyChat, type ChatRun, type ChatState } from "@/engine/reducer";
import { loopsStore } from "@/loops/live";
import { NEW_MISSION } from "@/mission/mission";
import type { TerminalPayload } from "@/nodes/types";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore, terminalOf } from "@/store/nodes";
import { subagentsStore } from "@/store/subagents";
import { terminalStatusStore } from "@/store/terminalStatus";
import { forgetPages, notePageThread } from "@/webAccess/pageThreads";
import { endDue, forgetReportedEnds, REPORTED_REST_MS, sweepReported } from "./reportedEnd";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/engine/link", () => ({ engineLink: { connection: {}, link: { phase: "connected" }, want: () => undefined, onChange: () => () => undefined } }));
vi.mock("@/engine/endAgent", async (original) => ({ ...(await original<typeof import("@/engine/endAgent")>()), endAgent: vi.fn() }));

const run = (over: Partial<ChatRun> = {}): ChatRun => ({ id: "r1", ordinal: 1, status: "completed", begun: true, ...over });
const talk = (over: Partial<ChatState>) => chatStore.setState((s) => ({ chats: { ...s.chats, a: { ...emptyChat, launched: true, runs: { r1: run() }, ...over } } }));
const change = (over: Partial<TerminalPayload>) => nodesStore.getState().update("a", over);
const agent = (id: string, over: Partial<TerminalPayload>) =>
  nodesStore.getState().create(id, { workspaceId: "w1", kind: "terminal", payload: { title: id, name: id, agent: "claude", cwd: "C:/api", shell: "default", command: "", engine: { threadId: `t-${id}`, model: "m", launched: true }, ...over } as TerminalPayload });
const doing = (activity: "idle" | "working" | "waiting", since = 1) => agentActivityStore.setState({ activities: { a: { activity, since } } } as never);
const tool = (toolName: string) => ({ records: { ...emptyChat.records, items: { i: { id: "i", toolName } } } });

beforeEach(async () => {
  mockIPC(() => undefined);
  document.body.innerHTML = "";
  nodesStore.setState({ nodes: {} });
  chatStore.setState({ links: { a: { state: "ready" } }, chats: {}, drafts: {}, files: {}, outbox: {} });
  subagentsStore.setState({ running: {} });
  loopsStore.setState({ loops: [], runtime: {} } as never);
  subagentSettingsStore.setState({ stopFinished: true, stopIdle: true });
  chatViewStore.setState({ open: false, nodeId: null });
  forgetPages();
  forgetReportedEnds();
  vi.mocked(endAgent).mockReset().mockResolvedValue("ended");
  await agent("parent", {});
  await agent("a", { spawnedBy: "parent", lastReport: { status: "done", summary: "" } });
  talk({});
  terminalStatusStore.getState().set("a", { state: "running" });
  doing("idle");
});

describe("endDue", () => {
  it("is a sub-agent's chat that reported done and rests", () => expect(endDue("a")).toBe(true));

  it("not before it has rested a moment: what comes on the heels of its report finds it running", () => {
    doing("idle", 1000);
    expect(endDue("a", 1000 + REPORTED_REST_MS - 1)).toBe(false);
    expect(endDue("a", 1000 + REPORTED_REST_MS)).toBe(true);
  });

  it.each<[string, () => unknown]>([
    ["still in its reporting turn", () => (talk({ runs: { r1: run({ status: "running" }) } }), doing("working"))],
    ["blocked", () => change({ lastReport: { status: "blocked", summary: "" } })],
    ["failed", () => change({ lastReport: { status: "failed", summary: "" } })],
    ["without a report", () => change({ lastReport: undefined })],
    ["a top agent", () => change({ spawnedBy: undefined })],
    ["a Manager", () => change({ coordinator: true })],
    ["the Decider", () => change({ decider: true })],
    ["of a mission", () => nodesStore.getState().create("f", { workspaceId: "w1", kind: "fleet", payload: { name: "Fleet", mission: { ...NEW_MISSION, state: "en_cours", members: [{ nodeId: "a" }] } } as never })],
    ["a loop's target", () => loopsStore.setState({ loops: [{ id: "l", targets: ["a"] }], runtime: { l: { running: true } } } as never)],
    ["with a sub-agent at work", async () => (await agent("child", { spawnedBy: "a" }), terminalStatusStore.getState().set("child", { state: "running" }))],
    ["with one of Claude's own sub-agents running", () => subagentsStore.setState({ running: { a: 1 } })],
    ["that set a cron", () => talk(tool("CronCreate"))],
    ["that set a wake-up", () => talk(tool("ScheduleWakeup"))],
    ["with words written to it", () => chatStore.getState().setDraft("a", "And also")],
    ["with a queued message", () => talk({ runs: { r1: run(), r2: run({ id: "r2", ordinal: 2, status: "queued", begun: false }) } })],
    ["waiting on a question", () => doing("waiting")],
    ["on the Chat view's screen", () => chatViewStore.setState({ open: true, nodeId: "a" })],
    ["on a browser page's screen", () => notePageThread(3, "t-a")],
    ["whose card has the keyboard", () => {
      document.body.innerHTML = '<div data-terminal="a" data-chat=""><textarea></textarea></div>';
      document.querySelector("textarea")!.focus();
    }],
    ["with Stop idle agents off", () => subagentSettingsStore.setState({ stopIdle: false })],
    ["with Stop finished agents off", () => subagentSettingsStore.setState({ stopFinished: false })],
    ["on another CLI", () => change({ agent: "codex" })],
    ["in a terminal", () => change({ engine: undefined })],
  ])("leaves one %s", async (_what, make) => {
    await make();
    expect(endDue("a")).toBe(false);
  });
});

describe("sweepReported", () => {
  const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

  it("ends it once, and leaves its card as it was: finished, neither stopped nor failed", async () => {
    const before = terminalOf(nodesStore.getState().nodes.a);
    sweepReported();
    sweepReported();
    await settled();
    sweepReported(Date.now() + 60_000);
    expect(endAgent).toHaveBeenCalledOnce();
    expect(terminalOf(nodesStore.getState().nodes.a)).toBe(before);
    expect(terminalStatusStore.getState().statuses.a).toEqual({ state: "running" });
  });

  it("ends it again after a later turn's report", async () => {
    sweepReported();
    await settled();
    talk({ runs: { r1: run(), r2: run({ id: "r2", ordinal: 2 }) } });
    sweepReported(Date.now() + 60_000);
    expect(endAgent).toHaveBeenCalledTimes(2);
  });

  it("asks again later about one the engine held back", async () => {
    vi.mocked(endAgent).mockResolvedValue("held");
    sweepReported();
    await settled();
    sweepReported(Date.now() + 1000);
    expect(endAgent).toHaveBeenCalledOnce();
    sweepReported(Date.now() + 60_000);
    expect(endAgent).toHaveBeenCalledTimes(2);
  });

  it("no longer holds once a word is written while the engine is asked", async () => {
    let still: (() => boolean) | undefined;
    vi.mocked(endAgent).mockImplementation(async (_connection, _node, _thread, holds) => ((still = holds), "held"));
    sweepReported();
    expect(still?.()).toBe(true);
    chatStore.getState().setDraft("a", "Wait");
    expect(still?.()).toBe(false);
  });
});
