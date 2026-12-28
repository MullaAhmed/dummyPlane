// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { finishAlertsStore } from "@/app/finishAlertsSetting";
import { nativeNotificationsStore } from "@/app/nativeNotifications";
import { osNotifyStore, resetShown } from "@/app/osNotify";
import type { Activity } from "@/ipc/activity";
import type { Mission } from "@/mission/mission";
import type { TerminalPayload } from "@/nodes/types";
import { onRecord, type Recorded } from "@/notifications/capture";
import { notificationsStore } from "@/notifications/store";
import { agentActivityStore } from "@/store/agentActivity";
import { deciderWaitsStore } from "@/store/deciderWaits";
import { nodesStore } from "@/store/nodes";
import { projectsStore } from "@/store/projects";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspacesStore } from "@/store/workspaces";
import { asksThePerson } from "@/agents/textQuestions";
import { setTextQuestion } from "@/store/textQuestions";
import { askAnswered, askIfAsked, forgetAsks, lastWords } from "./askedAlert";
import { installFinishAlerts, MIN_WORK_MS, SETTLE_MS } from "./finishAlert";

const win = vi.hoisted(() => ({ isFocused: vi.fn(() => Promise.resolve(false)), requestUserAttention: vi.fn(() => Promise.resolve()) }));
const screens = vi.hoisted(() => ({ text: {} as Record<string, string>, chats: {} as Record<string, { kind: string; role?: string; text?: string }[]> }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => win, UserAttentionType: { Critical: 1, Informational: 2 } }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(() => Promise.resolve()) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(() => Promise.resolve(() => undefined)) }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), dismiss: vi.fn() }) }));
vi.mock("@/commands/goToRun", () => ({ goToAgent: vi.fn(), goToNode: vi.fn(), nodeTarget: vi.fn(() => null) }));
vi.mock("@/canvas/arrive", () => ({ nodeInSight: vi.fn(() => false) }));
vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/autonomy/dispatch", () => ({ deciderTakesTurn: vi.fn(() => false) }));
vi.mock("@/nodes/terminal/registry", () => ({ freshText: vi.fn((nodeId: string) => screens.text[nodeId] ?? "") }));
vi.mock("@/engine/chatStore", () => ({ chatOf: vi.fn((nodeId: string) => ({ entries: screens.chats[nodeId] ?? [] })) }));

const terminal = (name: string, extra: Partial<TerminalPayload> = {}): TerminalPayload => ({ title: name, name, agent: "claude", cwd: "C:/code", shell: "default", command: "", ...extra });
const at = (nodeId: string, activity: Activity, since: number) => agentActivityStore.getState().apply({ nodeId, activity, since });

/** What Claude's screen shows after a turn that said `text`: its message, then its prompt box between two rules. */
const screen = (text: string) => `⏺ ${text}\n\n${"─".repeat(30)}\n❯ \n${"─".repeat(30)}\n  ⏵⏵ accept edits on`;

/** A turn of `ms` of work from `start`, then an idle that lasts. */
async function turn(nodeId: string, ms: number, start = 1_000) {
  at(nodeId, "working", start);
  at(nodeId, "idle", start + ms);
  await vi.advanceTimersByTimeAsync(SETTLE_MS);
}

const shown = () => vi.mocked(invoke).mock.calls.filter(([command]) => command === "toast_show").map(([, args]) => args as { tag: string; title: string; body: string });
const removed = () => vi.mocked(invoke).mock.calls.filter(([command]) => command === "toast_remove").map(([, args]) => (args as { tag: string }).tag);
const QUICK = 2_000;
const LONG = MIN_WORK_MS + 5_000;
let uninstall: () => void;
let recorded: Recorded[] = [];
let stopRecording: () => void = () => undefined;

const panel = () => notificationsStore.getState().entries.map(({ type, title, description, read, plane }) => ({ type, title, description, read, nodeId: plane.nodeId }));

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke).mockResolvedValue(undefined);
  win.isFocused.mockResolvedValue(false);
  win.requestUserAttention.mockResolvedValue(undefined);
  resetShown();
  forgetAsks();
  osNotifyStore.setState({ state: null, refused: null });
  finishAlertsStore.setState({ enabled: true });
  nativeNotificationsStore.setState({ enabled: true });
  projectsStore.setState({ view: "project" });
  workspacesStore.setState({
    activeId: "w1",
    workspaces: [{ id: "w1", projectId: "p1", name: "Workspace 1", position: 0, pantheon: null, kind: "canvas", folder: null }],
  });
  nodesStore.setState({
    nodes: {
      batman: { workspaceId: "w1", kind: "terminal", payload: terminal("Batman") },
      robin: { workspaceId: "w1", kind: "terminal", payload: terminal("Robin", { spawnedBy: "batman" }) },
      shell: { workspaceId: "w1", kind: "terminal", payload: terminal("", { agent: "shell" }) },
    },
  });
  terminalStatusStore.setState({ statuses: { batman: { state: "running" }, robin: { state: "exited", code: 0 }, shell: { state: "running" } } });
  agentActivityStore.setState({ activities: {} });
  deciderWaitsStore.setState({ autonomous: {}, released: {}, turnsBack: {} });
  screens.text = {};
  screens.chats = {};
  notificationsStore.setState({ entries: [] });

  uninstall = installFinishAlerts();
  recorded = [];
  // One listener: the notification panel as boot connects it, and a copy for the assertions.
  stopRecording = onRecord((n) => {
    recorded.push(n);
    notificationsStore.getState().add(n);
  });
});

afterEach(() => {
  stopRecording();

  uninstall();
  vi.useRealTimers();
});

describe("a top agent's turn that ends on a question", () => {
  it("notifies once, \"Batman · Asks you\" with the question's words, however short the turn: no 20 s minimum", async () => {
    screens.text.batman = screen("Done. Want me to push it?");
    await turn("batman", QUICK);
    expect(shown()).toHaveLength(1);
    expect(shown()[0]).toMatchObject({ title: "Batman · Asks you", body: "Want me to push it?" });
    expect(shown()[0].tag).toMatch(/^ask:batman:\d+$/);
    // It calls the person back: the taskbar flashes, critically.
    expect(win.requestUserAttention).toHaveBeenCalledExactlyOnceWith(1);
    // No finish after it: the turn was this question.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(shown()).toHaveLength(1);
  });

  it("says nothing of its own where its plan is ready: that wait tells it, whatever its last words ask", async () => {
    screens.text.batman = screen("Have a look. Want me to go ahead?");
    at("batman", "working", 1_000);
    setTextQuestion("batman", { question: "Its plan is ready", part: "Its plan is ready", since: 1, key: "plan-1", plan: true });
    at("batman", "idle", 1_000 + LONG);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(shown()).toEqual([]);
    setTextQuestion("batman", null);
  });

  it("keeps the question in the panel, as a question, unread", async () => {
    screens.text.batman = screen("Done. Want me to push it?");
    await turn("batman", QUICK);
    expect(panel()).toEqual([{ type: "question", title: "Batman · Asks you", description: "Want me to push it?", read: false, nodeId: "batman" }]);
    expect(recorded).toMatchObject([{ type: "question", kind: "info" }]);
  });

  it("keeps it in the panel whatever the window and the Windows switch: focused, or off", async () => {
    win.isFocused.mockResolvedValue(true);
    nativeNotificationsStore.setState({ enabled: false });
    screens.text.batman = screen("Which of the two databases should I use?");
    await turn("batman", QUICK);
    expect(shown()).toEqual([]);
    expect(win.requestUserAttention).not.toHaveBeenCalled();
    expect(panel().map((e) => [e.type, e.description])).toEqual([["question", "Which of the two databases should I use?"]]);
  });

  it("tells it even with the finish alerts switched off, as the question's own switch is the Windows one", async () => {
    finishAlertsStore.setState({ enabled: false });
    screens.text.batman = screen("Want me to push it?");
    await turn("batman", QUICK);
    // `settle` asks before the finish switch is read: a question is the person's however it stands.
    expect(shown().map((n) => n.title)).toEqual(["Batman · Asks you"]);
  });

  it("notifies even while a sub-agent of it works", async () => {
    terminalStatusStore.getState().set("robin", { state: "running" });
    at("robin", "working", 500);
    screens.text.batman = screen("Done. Want me to push it?");
    await turn("batman", QUICK);
    expect(shown().map((n) => [n.title, n.body])).toEqual([["Batman · Asks you", "Want me to push it?"]]);
  });

  it("cuts a long question to its first words, no code in it", async () => {
    screens.text.batman = screen("Should I run `rm -rf build` and then rebuild every package in the whole monorepo from scratch today?");
    await turn("batman", QUICK);
    const [{ body }] = shown();
    expect(body.length).toBeLessThanOrEqual(60);
    expect(body).not.toContain("rm -rf");
    expect(body.endsWith("…")).toBe(true);
  });

  it("reads an engine chat's last assistant message, not a screen", async () => {
    nodesStore.setState((s) => ({
      nodes: { ...s.nodes, batman: { workspaceId: "w1", kind: "terminal", payload: terminal("Batman", { engine: { threadId: "t1", model: "m" } }) } },
    }));
    screens.text.batman = screen("Nothing to see.");
    screens.chats.batman = [
      { kind: "message", role: "assistant", text: "Which branch should I use?" },
      { kind: "message", role: "user", text: "main" },
      { kind: "message", role: "assistant", text: "Pushed it. Want me to open a PR?" },
      { kind: "tool" },
    ];
    await turn("batman", QUICK);
    expect(shown().map((n) => [n.title, n.body])).toEqual([["Batman · Asks you", "Want me to open a PR?"]]);
  });

  it("an engine chat whose last assistant message asks nothing tells nothing", async () => {
    nodesStore.setState((s) => ({
      nodes: { ...s.nodes, batman: { workspaceId: "w1", kind: "terminal", payload: terminal("Batman", { engine: { threadId: "t1", model: "m" } }) } },
    }));
    screens.chats.batman = [{ kind: "message", role: "assistant", text: "Pushed it." }];
    await turn("batman", QUICK);
    expect(shown()).toEqual([]);
  });
});

describe("the same question, and its answer", () => {
  it("is not told twice when it is read again with no work between", async () => {
    screens.text.batman = screen("Want me to push it?");
    expect(askIfAsked("batman", 1)).toBe(true);
    expect(askIfAsked("batman", 2)).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(shown()).toHaveLength(1);
    expect(panel()).toHaveLength(1);
  });

  it("is told again when the question changes", async () => {
    screens.text.batman = screen("Want me to push it?");
    expect(askIfAsked("batman", 1)).toBe(true);
    screens.text.batman = screen("Should I open a pull request too?");
    expect(askIfAsked("batman", 2)).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(0);
    expect(shown().map((n) => n.body)).toEqual(["Want me to push it?", "Should I open a pull request too?"]);
  });

  it("takes its toast away and reads its panel question when the agent works again", async () => {
    screens.text.batman = screen("Done. Want me to push it?");
    await turn("batman", QUICK);
    const [{ tag }] = shown();
    expect(panel().map((e) => e.read)).toEqual([false]);
    at("batman", "working", 10_000);
    await vi.advanceTimersByTimeAsync(0);
    expect(removed()).toEqual([tag]);
    expect(panel().map((e) => e.read)).toEqual([true]);
  });

  it("takes it away when the agent's process ends", async () => {
    screens.text.batman = screen("Done. Want me to push it?");
    await turn("batman", QUICK);
    const [{ tag }] = shown();
    agentActivityStore.getState().remove("batman");
    await vi.advanceTimersByTimeAsync(0);
    expect(removed()).toEqual([tag]);
    expect(panel().map((e) => e.read)).toEqual([true]);
  });

  it("a later turn that asks the same words is a new question", async () => {
    screens.text.batman = screen("Done. Want me to push it?");
    await turn("batman", QUICK);
    await turn("batman", QUICK, 20_000);
    expect(shown().map((n) => n.title)).toEqual(["Batman · Asks you", "Batman · Asks you"]);
    expect(removed()).toHaveLength(1);
  });

  it("a turn that ends on no question forgets the last one, so the next question is told", async () => {
    screens.text.batman = screen("Want me to push it?");
    askIfAsked("batman", 1);
    screens.text.batman = screen("Pushed it.");
    expect(askIfAsked("batman", 2)).toBe(false);
    screens.text.batman = screen("Want me to push it?");
    askIfAsked("batman", 3);
    await vi.advanceTimersByTimeAsync(0);
    expect(shown()).toHaveLength(2);
  });

  it("askAnswered does nothing for an agent that told nothing", () => {
    askAnswered("batman");
    expect(removed()).toEqual([]);
  });
});

describe("who asks the person", () => {
  const ASK = "Done. Want me to push it?";

  it("a sub-agent opened with spawn_agent ending on a question tells nothing: its last words are for its parent", async () => {
    screens.text.robin = screen(ASK);
    await turn("robin", QUICK);
    await turn("robin", LONG, 50_000);
    expect(shown()).toEqual([]);
    expect(panel()).toEqual([]);
    expect(asksThePerson("robin")).toBe(false);
  });

  it("a mission member's question is its Manager's", async () => {
    const mission = { state: "en_cours", maxAgents: 2, members: [{ nodeId: "alfred", name: "Alfred", task: "Login", budgetMin: 20, linked: false, branch: "b", worktree: "w", sentAt: 1 }] } as Mission;
    nodesStore.setState((s) => ({
      nodes: { ...s.nodes, chef: { workspaceId: "w1", kind: "fleet", payload: { name: "Chef", mission } }, alfred: { workspaceId: "w1", kind: "terminal", payload: terminal("Alfred") } },
    }));
    terminalStatusStore.setState((s) => ({ statuses: { ...s.statuses, chef: { state: "running" }, alfred: { state: "running" } } }));
    screens.text.alfred = screen(ASK);
    await turn("alfred", QUICK);
    expect(shown()).toEqual([]);
    expect(asksThePerson("alfred")).toBe(false);
  });

  it("a Manager and a Decider are not asked of the person", () => {
    nodesStore.setState((s) => ({
      nodes: {
        ...s.nodes,
        boss: { workspaceId: "w1", kind: "terminal", payload: terminal("Manager", { role: "manager", fleet: "chef" }) },
        deciderNode: { workspaceId: "w1", kind: "terminal", payload: terminal("Decider", { decider: true }) },
      },
    }));
    expect(asksThePerson("boss")).toBe(false);
    expect(asksThePerson("deciderNode")).toBe(false);
  });

  it("a plain shell, a Fleet and an unknown node are not asked of the person", () => {
    nodesStore.setState((s) => ({ nodes: { ...s.nodes, chef: { workspaceId: "w1", kind: "fleet", payload: { name: "Chef" } } } }));
    expect(asksThePerson("shell")).toBe(false);
    expect(asksThePerson("chef")).toBe(false);
    expect(asksThePerson("nobody")).toBe(false);
    expect(asksThePerson("batman")).toBe(true);
  });

  it("an autonomous agent's question is left to the Decider: nothing here", async () => {
    deciderWaitsStore.setState({ autonomous: { batman: true } });
    screens.text.batman = screen(ASK);
    await turn("batman", QUICK);
    expect(shown()).toEqual([]);
    expect(panel()).toEqual([]);
  });

  it("an agent that is on no canvas tells nothing", () => {
    screens.text.ghost = screen(ASK);
    expect(askIfAsked("ghost")).toBe(false);
    expect(shown()).toEqual([]);
  });
});

describe("a turn that asks nothing", () => {
  it("a status report with a stock closer tells no ask, and no finish when it is under 20 s", async () => {
    screens.text.batman = screen("All tests pass. Anything else?");
    await turn("batman", QUICK);
    expect(shown()).toEqual([]);
    expect(panel()).toEqual([]);
  });

  it("the same report after a long turn is a finish (\"Ready\"), not an ask", async () => {
    screens.text.batman = screen("All tests pass. Anything else?");
    await turn("batman", LONG);
    expect(shown().map((n) => n.title)).toEqual(["Batman · Ready"]);
    expect(win.requestUserAttention).not.toHaveBeenCalled();
  });

  it("a question in code, or one the agent answers itself, asks nothing", async () => {
    screens.text.batman = screen("Why did it fail? Because the key was missing.");
    await turn("batman", QUICK);
    expect(shown()).toEqual([]);
  });

  it("an empty screen asks nothing", async () => {
    await turn("batman", QUICK);
    expect(shown()).toEqual([]);
  });

  it("a screen that cannot be read asks nothing and breaks nothing", async () => {
    const { freshText } = await import("@/nodes/terminal/registry");
    vi.mocked(freshText).mockImplementationOnce(() => {
      throw new Error("terminal is gone");
    });
    await turn("batman", QUICK);
    expect(shown()).toEqual([]);
  });
});

describe("lastWords", () => {
  it("reads a terminal's last message on its screen, a chat's last assistant message, and nothing for a node without an agent", () => {
    screens.text.batman = screen("First.\nSecond. Want me to push it?");
    expect(lastWords("batman")).toContain("Want me to push it?");
    expect(lastWords("nobody")).toBe("");
    nodesStore.setState((s) => ({
      nodes: { ...s.nodes, chat: { workspaceId: "w1", kind: "terminal", payload: terminal("Chat", { engine: { threadId: "t2", model: "m" } }) } },
    }));
    screens.chats.chat = [{ kind: "message", role: "user", text: "hi" }];
    expect(lastWords("chat")).toBe("");
    screens.chats.chat.push({ kind: "message", role: "assistant", text: "Hello?" });
    expect(lastWords("chat")).toBe("Hello?");
  });
});
