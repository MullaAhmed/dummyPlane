import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { nativeNotificationsStore } from "@/app/nativeNotifications";
import { notifyPerson, osNotifyStore, resetShown } from "@/app/osNotify";
import { goToAgent, goToNode } from "@/commands/goToRun";
import { reflectChat } from "@/engine/agentState";
import { agentActivityStore } from "@/store/agentActivity";
import { deciderWaitsStore, releaseWait } from "@/store/deciderWaits";
import { fleetDecisionsStore, type FleetDecision } from "@/store/fleetDecisions";
import { nodesStore } from "@/store/nodes";
import { projectsStore } from "@/store/projects";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspacesStore } from "@/store/workspaces";
import { readSource } from "@/theme/cssBlocks";
import { messages } from "@/i18n";
import { onRecord } from "@/notifications/capture";
import { notificationsStore, type NotificationEntry } from "@/notifications/store";
import type { Mission } from "@/mission/mission";
import type { TerminalPayload } from "@/nodes/types";
import { shellMessages } from "./messages";
import { installWaitingAlerts, noticeLine, PARENT_ANSWERS_MS } from "./waitingAlert";

const win = vi.hoisted(() => ({
  isFocused: vi.fn(() => Promise.resolve(false)),
  unminimize: vi.fn(() => Promise.resolve()),
  setFocus: vi.fn(() => Promise.resolve()),
  requestUserAttention: vi.fn(() => Promise.resolve()),
}));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => win, UserAttentionType: { Critical: 1, Informational: 2 } }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(() => Promise.resolve()) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(() => Promise.resolve(() => undefined)) }));
vi.mock("@/commands/goToRun", () => ({ goToAgent: vi.fn(), goToNode: vi.fn(), nodeTarget: vi.fn(() => null) }));

const apply = (nodeId: string, activity: "waiting" | "working") => agentActivityStore.getState().apply({ nodeId, activity, since: 1 });
const settled = () => (vi.isFakeTimers() ? vi.advanceTimersByTimeAsync(0) : new Promise((resolve) => setTimeout(resolve)));
const unregister = vi.fn();
const realOpen = projectsStore.getState().open;
const project = (id: string, name: string) => ({ id, name, path: `C:/${name}`, position: 0, lastOpenedAt: 0, workspaceCount: 1, missing: false, liveAgents: 0 });
const terminal = (name: string, extra: Partial<TerminalPayload> = {}): TerminalPayload => ({ title: name, name, agent: "claude", cwd: "C:/code", shell: "default", command: "", ...extra });
let uninstall: () => void;
// The notification panel, as boot connects it: a question is kept there, and read once its agent no longer waits.
let stopRecording: () => void = () => undefined;
const questions = () => notificationsStore.getState().entries.map(({ type, kind, title, description, read, plane }) => ({ type, kind, title, description, read, nodeId: plane.nodeId }));

/** The Windows notifications shown (`toast_show`), as Rust got them. */
const shown = () => vi.mocked(invoke).mock.calls.filter(([command]) => command === "toast_show").map(([, args]) => args as { tag: string; title: string; body: string });
/** The tags taken away (`toast_remove`). */
const removed = () => vi.mocked(invoke).mock.calls.filter(([command]) => command === "toast_remove").map(([, args]) => (args as { tag: string }).tag);
/** The tag of the notification shown for `nodeId` ("wait:<nodeId>:<since>"). */
const tagOf = (nodeId: string) => shown().find(({ tag }) => tag.split(":")[1] === nodeId)?.tag;

/** What Rust sends for a click on the notification `tag`: its event, with the tag. */
async function activate(tag: string) {
  const handler = vi.mocked(listen).mock.calls.find(([name]) => name === "toast-activated")?.[1] as unknown as (event: { payload: string }) => void;
  handler({ payload: tag });
  await settled();
}
/** A click on the notification shown for `nodeId`. */
const click = (nodeId: string) => activate(tagOf(nodeId) ?? `none:${nodeId}`);

beforeEach(() => {
  vi.clearAllMocks();
  win.isFocused.mockResolvedValue(false);
  win.requestUserAttention.mockResolvedValue(undefined);
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke).mockResolvedValue(undefined);
  vi.mocked(listen).mockReset();
  vi.mocked(listen).mockResolvedValue(unregister);
  resetShown();
  osNotifyStore.setState({ refused: null });
  nativeNotificationsStore.setState({ enabled: true });
  projectsStore.setState({ view: "project" });
  workspacesStore.setState({ workspaces: [{ id: "w1", projectId: "p1", name: "Workspace 1", position: 0, pantheon: null, kind: "canvas", folder: null }] });
  nodesStore.setState({
    nodes: {
      batman: { workspaceId: "w1", kind: "terminal", payload: { title: "Batman", name: "Batman", agent: "claude", cwd: "C:/code", shell: "default", command: "" } },
    },
  });
  terminalStatusStore.setState({ statuses: { batman: { state: "running" } } });
  agentActivityStore.setState({ activities: {} });
  deciderWaitsStore.setState({ autonomous: {}, released: {}, turnsBack: {} });
  notificationsStore.setState({ entries: [] });
  stopRecording = onRecord((n) => notificationsStore.getState().add(n));
  uninstall = installWaitingAlerts();
});

afterEach(() => {
  uninstall();
  stopRecording();
  projectsStore.setState({ open: realOpen });
});

describe("an autonomous agent's wait the Decider answers", () => {
  // 2026-12-17: Thor's question was recorded and notified at 16:52:49, its Decider got it at 16:53:04, and the user,
  // taken to it, answered first. The Decider's waits are no longer the user's until they go back to them.
  it("tells the user nothing while the Decider has it, then once when it goes back to them", async () => {
    deciderWaitsStore.setState({ autonomous: { batman: true } });
    apply("batman", "waiting");
    await settled();
    expect(questions()).toEqual([]);
    expect(shown()).toEqual([]);

    releaseWait("batman", 1);
    await settled();
    expect(questions()).toEqual([{ type: "question", kind: "info", title: "Batman · Waiting", description: "Has a question for you", read: false, nodeId: "batman" }]);
    expect(shown()).toHaveLength(1);

    // Told once: the same release again says nothing.
    releaseWait("batman", 1);
    await settled();
    expect(shown()).toHaveLength(1);
  });

  it("tells nobody again of a wait kept after a parent's pick of one part of its dialog", async () => {
    apply("batman", "waiting");
    await settled();
    expect(shown()).toHaveLength(1);
    // The pick's Enter reads as the answer to Claude's hooks, then dummyPlane keeps the wait (`keepWaiting`).
    agentActivityStore.getState().apply({ nodeId: "batman", activity: "working", since: 2 });
    agentActivityStore.getState().hold("batman", { activity: "waiting", since: 1, kept: true });
    await settled();
    expect(shown()).toHaveLength(1);
    agentActivityStore.getState().hold("batman", null);
  });

  it("tells the user at once when the agent is switched off while it waits", async () => {
    deciderWaitsStore.setState({ autonomous: { batman: true } });
    apply("batman", "waiting");
    await settled();
    deciderWaitsStore.setState({ autonomous: {} });
    await settled();
    expect(shown()).toHaveLength(1);
  });
});

describe("what a notification says of the question", () => {
  it("says the question's first words, the panel's line and the notification's the same", async () => {
    agentActivityStore.getState().apply({ nodeId: "batman", activity: "waiting", since: 1, message: "Allow edits to src/cart/checkout.ts?" });
    await settled();
    expect(questions().map((q) => q.description)).toEqual(["Allow edits to src/cart/checkout.ts?"]);
    expect(shown()).toEqual([{ tag: "wait:batman:1", title: "Batman · Waiting", body: "Allow edits to src/cart/checkout.ts?" }]);
  });

  // Changed on purpose: Windows used to say the fixed "Has a question for you" whatever was asked; now it says the words (cut, no code).
  it("cuts a long question to 60 characters, on a word", async () => {
    const message = "Should I rename the checkout module and every one of its callers across the whole repository now?";
    agentActivityStore.getState().apply({ nodeId: "batman", activity: "waiting", since: 1, message });
    await settled();
    const [{ body }] = shown();
    expect(body.length).toBeLessThanOrEqual(60);
    expect(body).toBe("Should I rename the checkout module and every one of its…");
    expect(questions()[0].description).toBe(body);
  });

  it("says only the kind of an engine chat's approval, never the command", async () => {
    agentActivityStore.getState().apply({ nodeId: "batman", activity: "waiting", since: 1, message: "Wants to run a command: rm -rf x" });
    await settled();
    expect(shown().map((n) => n.body)).toEqual(["Wants to run a command"]);
    expect(questions().map((q) => q.description)).toEqual(["Wants to run a command"]);
    expect(JSON.stringify(vi.mocked(invoke).mock.calls)).not.toContain("rm -rf");
  });

  it("says the fixed line when the agent says nothing to show", async () => {
    agentActivityStore.getState().apply({ nodeId: "batman", activity: "waiting", since: 1, message: "   " });
    await settled();
    expect(shown().map((n) => n.body)).toEqual(["Has a question for you"]);
  });

  it("noticeLine: kinds alone, a question's first words, code and long tokens left out, the fixed line for nothing", () => {
    expect(noticeLine(undefined)).toBe("Has a question for you");
    expect(noticeLine("")).toBe("Has a question for you");
    expect(noticeLine("Wants to change a file: src/a.ts")).toBe("Wants to change a file");
    expect(noticeLine("Wants your approval: something")).toBe("Wants your approval");
    expect(noticeLine("Asks for a secret: API_KEY")).toBe("Asks for a secret");
    expect(noticeLine("Has a question")).toBe("Has a question");
    expect(noticeLine("Has a question: Which database should it use?")).toBe("Has a question: Which database should it use?");
    expect(noticeLine("Claude needs your permission to use Bash")).toBe("Claude needs your permission to use Bash");
    expect(noticeLine("Run `rm -rf /` now?")).toBe("Run … now?");
    expect(noticeLine("Use sk_live_abcdefghijklmnopqrstuvwxyz for it?")).toBe("Use … for it?");
    // An engine question keeps its "Has a question: " (16) and cuts the rest to 48: up to 64 characters, not 60.
    const long = noticeLine(`Has a question: ${"word ".repeat(30)}`);
    expect(long.length).toBeLessThanOrEqual(64);
    expect(long.startsWith("Has a question: word")).toBe(true);
    expect(long.endsWith("…")).toBe(true);
  });
});

describe("the notification panel", () => {
  const asked = { type: "question", kind: "info", title: "Batman · Waiting", description: "Has a question for you", nodeId: "batman" };

  it("keeps a question as it is asked, unread, with the Windows notification's words and the agent as its plane", async () => {
    apply("batman", "waiting");
    await settled();
    expect(questions()).toEqual([{ ...asked, read: false }]);
  });

  it("keeps it whatever the window and the Windows notifications setting: focused, with the setting off", async () => {
    win.isFocused.mockResolvedValue(true);
    nativeNotificationsStore.setState({ enabled: false });
    apply("batman", "waiting");
    await settled();
    expect(shown()).toEqual([]);
    expect(questions()).toEqual([{ ...asked, read: false }]);
  });

  it("keeps one per wait, and reads it once the agent no longer waits", async () => {
    apply("batman", "waiting");
    agentActivityStore.getState().apply({ nodeId: "batman", activity: "waiting", since: 2 });
    expect(questions()).toHaveLength(1);
    apply("batman", "working");
    expect(questions()).toEqual([{ ...asked, read: true }]);
    // Asked again: news again, in the place of the question it answered (one row per agent).
    apply("batman", "waiting");
    expect(questions().map((q) => q.read)).toEqual([false]);
  });

  it("reads it when the agent's process ends while it waits: it leaves the list", async () => {
    apply("batman", "waiting");
    agentActivityStore.getState().remove("batman");
    expect(questions()).toEqual([{ ...asked, read: true }]);
  });

  it("keeps nothing for an agent that is on no canvas", async () => {
    apply("closed", "waiting");
    await settled();
    expect(questions()).toEqual([]);
  });

  it("reads a question kept from before whose agent no longer waits, and leaves one whose agent still does", async () => {
    uninstall();
    const kept = (id: string, nodeId: string): NotificationEntry => ({
      id,
      at: 1,
      type: "question",
      kind: "info",
      title: `${nodeId} · Waiting`,
      read: false,
      plane: { projectId: "p1", workspaceId: "w1", nodeId, projectName: null, workspaceName: null },
    });
    notificationsStore.setState({ entries: [kept("a", "batman"), kept("b", "robin")] });
    agentActivityStore.getState().load([{ nodeId: "batman", activity: "waiting", since: 1 }]);
    uninstall = installWaitingAlerts();
    expect(notificationsStore.getState().entries.map((e) => [e.plane.nodeId, e.read])).toEqual([
      ["batman", false],
      ["robin", true],
    ]);
  });
});

describe("the Windows notification", () => {
  it("tells when an agent starts waiting and the window is not focused", async () => {
    apply("batman", "waiting");
    await settled();
    expect(shown()).toEqual([{ tag: "wait:batman:1", title: "Batman · Waiting", body: "Has a question for you" }]);
  });

  it("calls the person back: the taskbar flashes for a wait", async () => {
    apply("batman", "waiting");
    await settled();
    expect(win.requestUserAttention).toHaveBeenCalledExactlyOnceWith(1);
  });

  it("writes the finish's format: the agent and its state in the title, one line in the body, no app name (Windows shows it)", async () => {
    apply("batman", "waiting");
    await settled();
    const { title, body } = shown()[0];
    // The finish's notification (`./finishAlert`) builds its title with the same function: "Batman · Done".
    expect(title).toBe(messages(shellMessages).notification.title("Batman", messages(shellMessages).finishAlert.states.done).replace("Done", "Waiting"));
    // Changed on purpose: the finish says "asks ? n.asks : t.states[state]" now (a question it ends on is "Asks you").
    expect(readSource("shell/finishAlert.ts")).toContain("n.title(agent.name, asks ? n.asks : t.states[state])");
    expect(title).not.toContain("dummyPlane");
    expect(body).not.toContain("Batman");
  });

  it("stays silent when the window is focused: the notice is on screen", async () => {
    win.isFocused.mockResolvedValue(true);
    apply("batman", "waiting");
    await settled();
    expect(shown()).toEqual([]);
    expect(win.requestUserAttention).not.toHaveBeenCalled();
  });

  it("stays silent when the setting is off: nothing is shown, so no click comes, and the panel keeps the question", async () => {
    nativeNotificationsStore.setState({ enabled: false });
    apply("batman", "waiting");
    await settled();
    expect(shown()).toEqual([]);
    expect(win.requestUserAttention).not.toHaveBeenCalled();
    expect(questions()).toHaveLength(1);
    // Changed on purpose: a click used to come through the plugin whatever; now only a notification Rust showed can be clicked.
    await click("batman");
    expect(goToAgent).not.toHaveBeenCalled();
  });

  it("tells once per wait, not for every change around it", async () => {
    apply("batman", "working");
    apply("batman", "waiting");
    agentActivityStore.getState().apply({ nodeId: "batman", activity: "waiting", since: 2 });
    await settled();
    expect(shown()).toHaveLength(1);
  });

  it("ignores an agent that is not waiting in the open project", async () => {
    apply("closed", "waiting");
    await settled();
    expect(shown()).toEqual([]);
  });

  it("does not replay the agents already waiting when the interface reloads", async () => {
    uninstall();
    agentActivityStore.getState().load([{ nodeId: "batman", activity: "waiting", since: 1 }]);
    uninstall = installWaitingAlerts();
    agentActivityStore.getState().apply({ nodeId: "batman", activity: "waiting", since: 1 });
    await settled();
    expect(shown()).toEqual([]);
    const boot = readSource("app/boot.ts");
    expect(boot.indexOf("installWaitingAlerts()")).toBeGreaterThan(boot.indexOf("agentActivitySnapshot().then(takeActivity)"));
  });

  it("never lets a failure reach the app: a notification Windows refuses is logged, and the panel still keeps the question", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.mocked(invoke).mockRejectedValue("disabledForApplication");
    apply("batman", "waiting");
    await settled();
    expect(warn).toHaveBeenCalled();
    expect(osNotifyStore.getState().refused).toBe("disabledForApplication");
    expect(questions()).toHaveLength(1);
    warn.mockRestore();
  });

  // Changed on purpose: an unreadable window counts as in front (`windowInFront`), so nothing is sent and nothing is logged.
  it("counts a window it cannot read as in front: nothing is sent, the panel keeps the question", async () => {
    win.isFocused.mockRejectedValue(new Error("no window"));
    apply("batman", "waiting");
    await settled();
    expect(shown()).toEqual([]);
    expect(questions()).toHaveLength(1);
  });

  it("stops when uninstalled", async () => {
    uninstall();
    apply("batman", "waiting");
    await settled();
    expect(shown()).toEqual([]);
    expect(unregister).toHaveBeenCalled();
  });
});

describe("taking a notification away", () => {
  it("withdraws it with its tag when the wait ends, once", async () => {
    apply("batman", "waiting");
    await settled();
    expect(removed()).toEqual([]);
    apply("batman", "working");
    await settled();
    expect(removed()).toEqual(["wait:batman:1"]);
    agentActivityStore.getState().apply({ nodeId: "batman", activity: "idle", since: 3 });
    await settled();
    expect(removed()).toEqual(["wait:batman:1"]);
  });

  it("withdraws it when the agent's process ends while it waits", async () => {
    apply("batman", "waiting");
    await settled();
    agentActivityStore.getState().remove("batman");
    await settled();
    expect(removed()).toEqual(["wait:batman:1"]);
  });

  it("has nothing to take away for a wait that was never shown (window in front)", async () => {
    win.isFocused.mockResolvedValue(true);
    apply("batman", "waiting");
    await settled();
    apply("batman", "working");
    await settled();
    expect(removed()).toEqual([]);
  });

  it("takes away a stuck agent's notification too when it goes on", async () => {
    apply("batman", "waiting");
    await settled();
    // `alertStuck` (`@/mission/stalls`) shows its own, tagged "stuck:".
    await notifyPerson({ tag: "stuck:batman:9", nodeId: "batman", title: "Batman · Stuck", body: "Held long", calls: true });
    apply("batman", "working");
    await settled();
    expect(removed().sort()).toEqual(["stuck:batman:9", "wait:batman:1"]);
  });

  it("a click on a notification taken away does nothing: it is no longer known", async () => {
    apply("batman", "waiting");
    await settled();
    const tag = tagOf("batman")!;
    apply("batman", "working");
    await settled();
    await activate(tag);
    expect(win.setFocus).not.toHaveBeenCalled();
    expect(goToAgent).not.toHaveBeenCalled();
  });
});

describe("a click on the Windows notification", () => {
  it("brings the window back and goes to the agent", async () => {
    apply("batman", "waiting");
    await settled();
    await click("batman");
    expect(win.unminimize).toHaveBeenCalled();
    expect(win.setFocus).toHaveBeenCalled();
    expect(goToAgent).toHaveBeenCalledWith(expect.objectContaining({ id: "batman" }));
  });

  it("listens to the toast-activated event", async () => {
    expect(vi.mocked(listen).mock.calls.map(([name]) => name)).toEqual(["toast-activated"]);
  });

  // Changed on purpose: a click used to bring only the window back when the agent no longer waited; now an agent still on a canvas is reached.
  it("goes to the agent even if it no longer waits when the click comes", async () => {
    await notifyPerson({ tag: "wait:batman:1", nodeId: "batman", title: "Batman · Waiting", body: "x", calls: true });
    apply("batman", "working");
    await activate("wait:batman:1");
    expect(win.setFocus).toHaveBeenCalled();
    expect(goToAgent).toHaveBeenCalledWith(expect.objectContaining({ id: "batman" }));
  });

  it("opens the agent's project from the home screen", async () => {
    const open = vi.fn(async () => projectsStore.setState({ view: "project" }));
    projectsStore.setState({ view: "home", open, projects: [project("p1", "Alpha")] });
    apply("batman", "waiting");
    await settled();
    await click("batman");
    expect(open).toHaveBeenCalledWith("p1");
    expect(goToNode).toHaveBeenCalledWith("w1", "batman", "Batman", true);
  });

  it("arrives on an agent that finished, though it does not wait (./finishAlert)", async () => {
    apply("batman", "working");
    await notifyPerson({ tag: "finish:batman:5", nodeId: "batman", title: "Batman · Done", body: "Login fixed", finished: true });
    await activate("finish:batman:5");
    expect(win.setFocus).toHaveBeenCalled();
    expect(goToAgent).toHaveBeenCalledWith(expect.objectContaining({ id: "batman", kind: "terminal", workspaceId: "w1" }));
  });

  it("only brings the window back when the agent that finished is gone", async () => {
    await notifyPerson({ tag: "finish:gone:5", nodeId: "gone", title: "Gone · Done", body: "x", finished: true });
    await activate("finish:gone:5");
    expect(win.setFocus).toHaveBeenCalled();
    expect(goToAgent).not.toHaveBeenCalled();
  });

  it("only brings the window back when its agent was closed meanwhile", async () => {
    apply("batman", "waiting");
    await settled();
    nodesStore.setState({ nodes: {} });
    await click("batman");
    expect(win.setFocus).toHaveBeenCalled();
    expect(goToAgent).not.toHaveBeenCalled();
  });

  it("ignores a click on a notification it did not show", async () => {
    apply("batman", "waiting");
    await settled();
    await activate("wait:other:9");
    expect(win.setFocus).not.toHaveBeenCalled();
    expect(goToAgent).not.toHaveBeenCalled();
  });

  it("goes only once for one notification: a second click on it is unknown", async () => {
    apply("batman", "waiting");
    await settled();
    const tag = tagOf("batman")!;
    await activate(tag);
    await activate(tag);
    expect(goToAgent).toHaveBeenCalledTimes(1);
  });

  it("logs a window that cannot come back", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    win.setFocus.mockRejectedValueOnce(new Error("no window"));
    apply("batman", "waiting");
    await settled();
    await click("batman");
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("keeps the app starting when the click cannot be listened to", async () => {
    uninstall();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.mocked(listen).mockRejectedValue(new Error("no event system"));
    uninstall = installWaitingAlerts();
    await settled();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

it("is allowed to bring the window back, and to flash the taskbar", () => {
  const capabilities = readSource("../src-tauri/capabilities/default.json");
  for (const permission of ["core:window:allow-set-focus", "core:window:allow-unminimize", "core:window:allow-request-user-attention"]) expect(capabilities).toContain(permission);
});

describe("a Fleet that waits on the user's decision", () => {
  const plan: FleetDecision = { kind: "plan", since: 5, message: "Checkout coupons · 4 sub-tasks" };
  const decide = (decision?: FleetDecision) => fleetDecisionsStore.setState({ decisions: decision ? { atlas: decision } : {} });

  beforeEach(() => {
    nodesStore.setState((s) => ({ nodes: { ...s.nodes, atlas: { workspaceId: "w1", kind: "fleet", payload: { name: "Atlas" } } } }));
    terminalStatusStore.setState((s) => ({ statuses: { ...s.statuses, atlas: { state: "running" } } }));
    // Its terminal rests at its prompt: its agent waits on nothing.
    agentActivityStore.getState().apply({ nodeId: "atlas", activity: "idle", since: 1 });
  });

  afterEach(() => decide());

  // Fleet decisions keep their fixed lines: the message under them is the panel's, never a notification's.
  it("is a question in the panel and a Windows notification, in fixed words, read once the decision is taken", async () => {
    decide(plan);
    await settled();
    expect(questions()).toEqual([{ type: "question", kind: "info", title: "Atlas · Waiting", description: "Has a plan for your go-ahead", read: false, nodeId: "atlas" }]);
    expect(shown()).toEqual([{ tag: "wait:atlas:5", title: "Atlas · Waiting", body: "Has a plan for your go-ahead" }]);
    // Its terminal goes on meanwhile: no news, the same wait.
    agentActivityStore.getState().apply({ nodeId: "atlas", activity: "working", since: 6 });
    expect(questions()).toHaveLength(1);
    decide();
    expect(questions().map((q) => q.read)).toEqual([true]);
  });

  it("says what Land and Clean up ask, never the branch nor the folder: a notification can show on the lock screen", async () => {
    decide({ kind: "land", since: 7, message: "Land the mission on main?" });
    decide({ kind: "leftovers", since: 8, message: "Clean up the leftovers of past missions?" });
    await settled();
    expect(shown().map((n) => n.body)).toEqual(["Asks to land its mission"]);
    decide();
    decide({ kind: "leftovers", since: 9 });
    await settled();
    expect(shown().map((n) => n.body)).toEqual(["Asks to land its mission", "Asks to clean up leftovers"]);
  });

  it("tells a team member's blocked report as Blocked, in a fixed line: its question is for the panel, never the lock screen", async () => {
    nodesStore.setState((s) => ({ nodes: { ...s.nodes, aqua: { workspaceId: "w1", kind: "terminal", payload: { title: "Aquaman", name: "Aquaman", agent: "claude", cwd: "C:/code", shell: "default", command: "" } } } }));
    terminalStatusStore.setState((s) => ({ statuses: { ...s.statuses, aqua: { state: "running" } } }));
    agentActivityStore.getState().apply({ nodeId: "aqua", activity: "idle", since: 1 });
    fleetDecisionsStore.setState({ decisions: { aqua: { kind: "blocked", since: 9, message: "Which codes should the tests use?" } } });
    await settled();
    expect(questions()).toEqual([{ type: "question", kind: "info", title: "Aquaman · Blocked", description: "Reported blocked and needs your answer", read: false, nodeId: "aqua" }]);
    expect(shown()).toEqual([{ tag: "wait:aqua:9", title: "Aquaman · Blocked", body: "Reported blocked and needs your answer" }]);
    // The person answers it (its report is cleared): the question is read.
    fleetDecisionsStore.setState({ decisions: {} });
    expect(questions().map((q) => q.read)).toEqual([true]);
  });

  it("is not told again when it was found standing, as its Fleet was first read: the notice and the counts still show it", async () => {
    decide({ ...plan, standing: true });
    await settled();
    expect(questions()).toEqual([]);
    expect(shown()).toEqual([]);
  });
});

describe("a sub-agent's or a mission member's wait (its parent or Manager may answer it first)", () => {
  const mission = { state: "en_cours", maxAgents: 2, members: [{ nodeId: "alfred", name: "Alfred", task: "Login", budgetMin: 20, linked: false, branch: "b", worktree: "w", sentAt: 1 }] } as Mission;

  beforeEach(() => {
    vi.useFakeTimers();
    nodesStore.setState((s) => ({
      nodes: {
        ...s.nodes,
        robin: { workspaceId: "w1", kind: "terminal", payload: terminal("Robin", { spawnedBy: "batman" }) },
        orphan: { workspaceId: "w1", kind: "terminal", payload: terminal("Orphan", { spawnedBy: "gone" }) },
        chef: { workspaceId: "w1", kind: "fleet", payload: { name: "Chef", mission } },
        alfred: { workspaceId: "w1", kind: "terminal", payload: terminal("Alfred") },
      },
    }));
    terminalStatusStore.setState((s) => ({ statuses: { ...s.statuses, robin: { state: "running" }, orphan: { state: "running" }, chef: { state: "running" }, alfred: { state: "running" } } }));
  });

  afterEach(() => vi.useRealTimers());

  it("sends nothing at once, and sends after 45 s if it still waits; the panel has the question at once", async () => {
    apply("robin", "waiting");
    await settled();
    expect(shown()).toEqual([]);
    expect(questions().map((q) => [q.title, q.read])).toEqual([["Robin · Waiting", false]]);
    await vi.advanceTimersByTimeAsync(PARENT_ANSWERS_MS - 1);
    expect(shown()).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(shown()).toEqual([{ tag: "wait:robin:1", title: "Robin · Waiting", body: "Has a question for you" }]);
    expect(win.requestUserAttention).toHaveBeenCalledTimes(1);
  });

  it("sends nothing at all if it stopped waiting before the 45 s", async () => {
    apply("robin", "waiting");
    await vi.advanceTimersByTimeAsync(PARENT_ANSWERS_MS - 5_000);
    apply("robin", "working");
    await vi.advanceTimersByTimeAsync(PARENT_ANSWERS_MS * 2);
    expect(shown()).toEqual([]);
    expect(win.requestUserAttention).not.toHaveBeenCalled();
    expect(questions().map((q) => q.read)).toEqual([true]);
  });

  it("sends nothing for a wait that ended and began again, until 45 s after the second one", async () => {
    apply("robin", "waiting");
    await vi.advanceTimersByTimeAsync(30_000);
    apply("robin", "working");
    agentActivityStore.getState().apply({ nodeId: "robin", activity: "waiting", since: 2 });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(shown()).toEqual([]);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(shown().map((n) => n.tag)).toEqual(["wait:robin:2"]);
  });

  it("sends nothing when the agent is uninstalled meanwhile", async () => {
    apply("robin", "waiting");
    await settled();
    uninstall();
    await vi.advanceTimersByTimeAsync(PARENT_ANSWERS_MS * 2);
    expect(shown()).toEqual([]);
  });

  it("a mission member's wait waits for its Manager the same way", async () => {
    apply("alfred", "waiting");
    await settled();
    expect(shown()).toEqual([]);
    await vi.advanceTimersByTimeAsync(PARENT_ANSWERS_MS);
    expect(shown().map((n) => n.title)).toEqual(["Alfred · Waiting"]);
  });

  it("a sub-agent whose parent is gone is the person's at once", async () => {
    apply("orphan", "waiting");
    await settled();
    expect(shown().map((n) => n.title)).toEqual(["Orphan · Waiting"]);
  });

  it("a top agent's wait is not delayed", async () => {
    apply("batman", "waiting");
    await settled();
    expect(shown()).toHaveLength(1);
  });

  it("takes the notification away once the sub-agent's wait ends after it was shown", async () => {
    apply("robin", "waiting");
    await vi.advanceTimersByTimeAsync(PARENT_ANSWERS_MS);
    apply("robin", "working");
    await settled();
    expect(removed()).toEqual(["wait:robin:1"]);
  });
});

describe("an agent of a project left for another (the user, 2026-12-11: a persistent notification)", () => {
  const tab = (id: string, projectId: string) => ({ id, projectId, name: "Main", position: 0, pantheon: null, kind: "canvas" as const, folder: null });
  const open = vi.fn(async () => workspacesStore.setState({ projectId: "p2", workspaces: [tab("w2", "p2")] }));

  beforeEach(() => {
    projectsStore.setState({ view: "project", open, projects: [project("p1", "Alpha"), project("p2", "example-project")] });
    // p2 was open before p1: its tab is remembered and its agents still run.
    workspacesStore.setState({ projectId: "p2", workspaces: [tab("w2", "p2")] });
    workspacesStore.setState({ projectId: "p1", workspaces: [tab("w1", "p1")] });
    nodesStore.setState({
      nodes: {
        ...nodesStore.getState().nodes,
        cyborg: { workspaceId: "w2", kind: "terminal", payload: { title: "Cyborg", name: "Cyborg", agent: "claude", cwd: "C:/code", shell: "default", command: "" } },
      },
    });
    terminalStatusStore.setState({ statuses: { batman: { state: "running" }, cyborg: { state: "running" } } });
  });

  it("is told on Windows, with its project's name, and kept in the panel under its project", async () => {
    apply("cyborg", "waiting");
    await settled();
    expect(shown()).toEqual([{ tag: "wait:cyborg:1", title: "Cyborg · Waiting", body: "example-project · Has a question for you" }]);
    expect(notificationsStore.getState().entries.map((e) => [e.title, e.plane.projectId, e.plane.workspaceId])).toEqual([["Cyborg · Waiting", "p2", "w2"]]);
  });

  it("opens its project, its tab and the agent on a click", async () => {
    apply("cyborg", "waiting");
    await settled();
    await click("cyborg");
    expect(open).toHaveBeenCalledWith("p2");
    expect(goToNode).toHaveBeenCalledWith("w2", "cyborg", "Cyborg", true);
    expect(goToAgent).not.toHaveBeenCalled();
  });

  it("stays quiet while its Decider answers", async () => {
    deciderWaitsStore.setState({ autonomous: { cyborg: true } });
    apply("cyborg", "waiting");
    await settled();
    expect(shown()).toEqual([]);
    expect(questions()).toEqual([]);
  });

  it("is told once, whatever project is opened while it waits, a chat of the engine's as a terminal", async () => {
    apply("batman", "waiting");
    reflectChat("cyborg", { status: "running", activity: { activity: "waiting", message: "Command: git push" } });
    await settled();
    workspacesStore.setState({ projectId: "p2", workspaces: [tab("w2", "p2")] });
    reflectChat("cyborg", { status: "running", activity: { activity: "waiting", message: "Command: git push" } });
    workspacesStore.setState({ projectId: "p1", workspaces: [tab("w1", "p1")] });
    await settled();
    expect(shown().map(({ tag }) => tag.split(":")[1])).toEqual(["batman", "cyborg"]);
    expect(notificationsStore.getState().entries).toHaveLength(2);
  });
});
