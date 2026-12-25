// @vitest-environment happy-dom
/**
 * The notices of work that did not end by itself (cut off, or never started), and of agents on canvases not opened since
 * the app started: each told once, with its reason, and never what the person did or sees.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";
import { canvasAgentsStore } from "@/agents/canvasAgents";
import { finishAlertsStore } from "@/app/finishAlertsSetting";
import { nativeNotificationsStore } from "@/app/nativeNotifications";
import { osNotifyStore, resetShown } from "@/app/osNotify";
import { activeTerminalStore } from "@/canvas/activeTerminal";
import { forgetChat, reflectChat, type ChatAgentState } from "@/engine/agentState";
import type { Mission } from "@/mission/mission";
import type { TerminalPayload } from "@/nodes/types";
import { onRecord } from "@/notifications/capture";
import { notificationsStore } from "@/notifications/store";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore, type NodeRecord } from "@/store/nodes";
import { projectsStore } from "@/store/projects";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspacesStore } from "@/store/workspaces";
import { installFinishAlerts, MIN_WORK_MS, SETTLE_MS } from "./finishAlert";
import { installWaitingAlerts } from "./waitingAlert";

const win = vi.hoisted(() => ({ isFocused: vi.fn(() => Promise.resolve(false)), requestUserAttention: vi.fn(() => Promise.resolve()) }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => win, UserAttentionType: { Critical: 1, Informational: 2 } }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(() => Promise.resolve()) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(() => Promise.resolve(() => undefined)) }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), dismiss: vi.fn() }) }));
vi.mock("@/canvas/arrive", () => ({ nodeInSight: vi.fn(() => false) }));
vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/autonomy/dispatch", () => ({ deciderTakesTurn: vi.fn(() => false) }));

const terminal = (workspaceId: string, name: string, extra: Partial<TerminalPayload> = {}): NodeRecord => ({ workspaceId, kind: "terminal", payload: { title: name, name, agent: "claude", cwd: "C:/code", shell: "default", command: "", ...extra } });
const workspace = (id: string, name: string) => ({ id, projectId: "p1", name, position: 0, pantheon: null, kind: "canvas" as const, folder: null });
const notified = () =>
  vi
    .mocked(invoke)
    .mock.calls.filter(([command]) => command === "toast_show")
    .map(([, args]) => {
      const { title, body } = args as { title: string; body: string };
      return { title, body };
    });
const entries = () => notificationsStore.getState().entries;
const state = (nodeId: string, activity: NonNullable<ChatAgentState["activity"]>, now = Date.now()) => reflectChat(nodeId, { status: "running", activity }, now);
/** A turn of `ms` of work, then what it ends on, looked at long after. */
async function turn(nodeId: string, end: Omit<NonNullable<ChatAgentState["activity"]>, "activity"> = {}, ms = 2_000) {
  state(nodeId, { activity: "working" });
  await vi.advanceTimersByTimeAsync(ms);
  state(nodeId, { activity: "idle", ...end });
  await vi.advanceTimersByTimeAsync(SETTLE_MS * 3);
}

let uninstall: (() => void)[] = [];
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  win.isFocused.mockResolvedValue(false);
  vi.mocked(invoke).mockReset().mockResolvedValue(undefined);
  resetShown();
  osNotifyStore.setState({ refused: null });
  finishAlertsStore.setState({ enabled: true });
  nativeNotificationsStore.setState({ enabled: true });
  projectsStore.setState({ view: "project" });
  activeTerminalStore.setState({ id: null });
  workspacesStore.setState({ projectId: "p1", activeId: "w1", workspaces: [workspace("w1", "Workspace 1"), workspace("w2", "Workspace 2")] });
  nodesStore.setState({ nodes: { batman: terminal("w1", "Batman"), robin: terminal("w1", "Robin", { spawnedBy: "batman" }) } });
  canvasAgentsStore.setState({ byProject: {} });
  terminalStatusStore.setState({ statuses: {} });
  agentActivityStore.setState({ activities: {} });
  notificationsStore.setState({ entries: [] });
  uninstall = [onRecord((n) => notificationsStore.getState().add(n)), installWaitingAlerts(), installFinishAlerts()];
});
afterEach(() => {
  for (const stop of uninstall) stop();
  for (const id of ["batman", "robin", "flash", "wally", "dick"]) forgetChat(id);
  canvasAgentsStore.setState({ byProject: {} });
  vi.useRealTimers();
});

describe("a turn that was cut off", () => {
  it.each(["person", "someone"] as const)("says nothing of a stop by %s", async (stop) => {
    await turn("batman", { interrupted: true, stop }, MIN_WORK_MS * 2);
    expect(notified()).toEqual([]);
    expect(entries()).toEqual([]);
  });

  it.each([
    ["guard", "the safety check missed a step"],
    ["agent", "Another agent stopped it"],
    ["app", "dummyPlane stopped it before"],
    [undefined, "was cut off"],
  ] as const)("is told once with its reason, stopped by %s", async (stop, words) => {
    await turn("batman", { interrupted: true, ...(stop ? { stop } : {}) });
    expect(notified()).toEqual([{ title: "Batman · Interrupted", body: expect.stringContaining(words) }]);
    expect(entries()).toMatchObject([{ type: "finished", kind: "warning" }]);
  });

  it("is told of a sub-agent only when the safety check stopped it, however the finish switch stands", async () => {
    await turn("robin", { interrupted: true, stop: "agent" });
    expect(notified()).toEqual([]);
    finishAlertsStore.setState({ enabled: false });
    await turn("robin", { interrupted: true, stop: "guard" });
    expect(notified().map((n) => n.title)).toEqual(["Robin · Interrupted"]);
  });

  it("from before the app started is not told", async () => {
    state("batman", { activity: "idle", interrupted: true });
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    expect(notified()).toEqual([]);
  });

  it("is only listed, read, for a person looking at the agent", async () => {
    win.isFocused.mockResolvedValue(true);
    activeTerminalStore.setState({ id: "batman" });
    await turn("batman", { interrupted: true, stop: "guard" });
    expect(toast).not.toHaveBeenCalled();
    expect(entries()).toMatchObject([{ read: true }]);
  });
});

describe("a first message that failed before any turn", () => {
  it("is told once, with why, though the agent rested all along", async () => {
    state("batman", { activity: "idle" });
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    state("batman", { activity: "idle", failed: "No such folder", unstarted: true });
    await vi.advanceTimersByTimeAsync(SETTLE_MS * 3);
    expect(notified()).toEqual([{ title: "Batman · Failed", body: "No such folder" }]);
  });

  it("is not told when a second try goes through at once", async () => {
    state("batman", { activity: "idle" });
    state("batman", { activity: "idle", failed: "No such folder", unstarted: true });
    state("batman", { activity: "working" });
    await vi.advanceTimersByTimeAsync(SETTLE_MS * 2);
    expect(notified()).toEqual([]);
  });
});

describe("an agent on a canvas not opened since the app started", () => {
  const unread = {
    flash: terminal("w2", "Flash"),
    wally: terminal("w2", "Wally", { spawnedBy: "flash" }),
    oracle: { workspaceId: "w2", kind: "fleet", payload: { name: "Oracle", mission: { state: "en_cours", members: [{ nodeId: "dick" }] } as unknown as Mission } } as NodeRecord,
    dick: terminal("w2", "Dick"),
  };
  beforeEach(() => canvasAgentsStore.setState({ byProject: { p1: unread } }));

  it("is told when it finishes, on its own canvas, and no canvas is read for it", async () => {
    await turn("flash", {}, MIN_WORK_MS * 2);
    expect(notified().map((n) => n.title)).toEqual(["Flash · Ready"]);
    expect(entries()).toMatchObject([{ read: false, plane: { nodeId: "flash", workspaceId: "w2", projectId: "p1" } }]);
    expect(vi.mocked(invoke).mock.calls.filter(([command]) => command === "load_workspace")).toEqual([]);
  });

  it("is told once when it waits, not again as its canvas is read, and its row is read once it is answered", async () => {
    state("flash", { activity: "waiting", message: "Has a question: Which folder?" });
    await vi.advanceTimersByTimeAsync(0);
    expect(notified()).toEqual([{ title: "Flash · Waiting", body: "Has a question: Which folder?" }]);
    expect(entries()).toMatchObject([{ type: "question", read: false, plane: { nodeId: "flash", workspaceId: "w2" } }]);
    nodesStore.setState((s) => ({ nodes: { ...s.nodes, ...unread } }));
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    expect(notified()).toHaveLength(1);
    state("flash", { activity: "working" });
    expect(entries()[0].read).toBe(true);
  });

  it("says nothing while its sub-agents work, nor of their ends, nor of a running mission's member", async () => {
    state("wally", { activity: "working" });
    await turn("flash", {}, MIN_WORK_MS * 2);
    await turn("wally", {}, MIN_WORK_MS * 2);
    await turn("dick", {}, MIN_WORK_MS * 2);
    expect(notified()).toEqual([]);
  });
});
