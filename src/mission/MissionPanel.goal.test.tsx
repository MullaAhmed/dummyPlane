// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { toast } from "sonner";
import { FLEET_CAPABLE } from "@/fleet/capable";
import type { AgentId } from "@/ipc/pty";
import { canvasStore } from "@/canvas/canvasStore";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { setAnswerHold } from "@/lib/answerHold";
import { goalFocusTaken, goalStore, markGoalSent, SENT_MS, wantGoalFocus } from "./goalStore";
import { leftoversStore } from "./leftovers";
import { missionMessages } from "./messages";
import { NEW_MISSION, type Mission } from "./mission";
import { MissionPanel } from "./MissionPanel";
import { setMission } from "./store";

// What a press does, not when it counts: that is unreadAnswers.test.tsx's.
setAnswerHold(0);

/**
 * The goal field of a Fleet with no goal (D-16, audit 3): a text area at the head of the panel, Enter sends it, Shift+Enter
 * adds a line, Start sends it too. It writes to the Fleet as the command bar does (`sendCommand`), for any CLI; a terminal
 * that is starting, stopped or waiting is left alone and said so.
 */

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() } }));
vi.mock("@/canvas/focusNode", () => ({ focusNode: vi.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const t = missionMessages;
let host: HTMLDivElement;
let root: Root;
let sent: { nodeId: string; text: string }[];

const oneLeftover = {
  at: 9,
  project: "C:/code/proj",
  leftovers: {
    target: "main",
    keptFolder: "C:\\code\\proj.worktrees\\.kept",
    worktrees: [{ name: "alpha-thor", path: "C:\\code\\proj.worktrees\\alpha-thor", branch: "dummyplane/alpha-thor", wip: false, moves: [], moveCount: 0, gone: false }],
    branches: [{ name: "dummyplane/alpha", head: "a1" }],
    trash: [],
    strays: [],
  },
};

beforeEach(() => {
  sent = [];
  goalStore.setState({ at: {} });
  goalFocusTaken();
  terminalStatusStore.setState({ statuses: { chef: { state: "running" } } });
  agentActivityStore.setState({ activities: {}, under: {} });
  canvasStore.setState({ activeNode: "chef" });
  mockIPC((cmd, args) => {
    if (cmd === "pty_send_text") sent.push({ nodeId: (args as { nodeId: string }).nodeId, text: (args as { text: string }).text });
    return undefined;
  });
  vi.mocked(toast.warning).mockClear();
  vi.mocked(toast.error).mockClear();
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  nodesStore.setState({ nodes: {} });
  leftoversStore.setState({ asks: {} });
  canvasStore.setState({ activeNode: null });
  terminalStatusStore.setState({ statuses: {} });
  clearMocks();
});

async function show(mission?: Partial<Mission>, agent: AgentId = "claude") {
  await nodesStore.getState().create("chef", {
    workspaceId: "w1",
    kind: "fleet",
    payload: {
      name: "Chef",
      ...(mission ? { mission: { ...NEW_MISSION, ...mission } } : {}),
      session: { title: "Chef", name: "Chef", agent, cwd: "C:/p", shell: "default" as const, command: "" },
    },
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<MissionPanel nodeId="chef" />));
}

const field = () => host.querySelector<HTMLTextAreaElement>("[data-goal-field] textarea");
const start = () => [...host.querySelectorAll("button")].find((b) => b.textContent === t.goal.start) as HTMLButtonElement | undefined;
const statusText = () => host.querySelector("header[data-mission-status] [data-status-line]")!.textContent ?? "";
const dotOf = () => host.querySelector("header [data-status]")!.getAttribute("data-status");

async function typeGoal(value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field()!, value);
    field()!.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
/** A key on the field; whether the page's default for it was left alone (Shift+Enter's new line). */
async function press(key: string, init: KeyboardEventInit = {}): Promise<boolean> {
  let allowed = true;
  await act(async () => {
    allowed = field()!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }));
  });
  return allowed;
}
const frames = () =>
  act(async () => {
    for (let frame = 0; frame < 2; frame++) await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
  });
const working = (since = Date.now()) => act(async () => agentActivityStore.setState({ activities: { chef: { activity: "working", since } } }));
const idle = () => act(async () => agentActivityStore.setState({ activities: { chef: { activity: "idle", since: Date.now() } } }));

describe("the goal field", () => {
  it("takes the keyboard on the Fleet the person just made, which is neither active nor selected yet", async () => {
    canvasStore.setState({ activeNode: null });
    wantGoalFocus("chef");
    await show();
    expect(document.activeElement).toBe(field());
  });

  it("stands at the head of a Fleet with no goal, takes the keyboard, and the status line says Ready for a goal", async () => {
    await show();
    expect(field()).not.toBeNull();
    expect(field()!.getAttribute("aria-label")).toBe("Goal");
    expect(field()!.getAttribute("placeholder")).toBe(t.goal.placeholder);
    expect(document.activeElement).toBe(field());
    // At the head of the body: above the rows that set the team up.
    expect(host.querySelector("[data-mission-body]")!.firstElementChild).toBe(host.querySelector("[data-goal-field]"));
    expect(statusText()).toContain("Ready for a goal");
    expect(statusText()).not.toContain("write it above");
    expect(dotOf()).toBe("idle");
    expect(start()!.disabled).toBe(true);
    // The hint says the keys.
    expect(host.querySelector("[data-goal-field]")!.textContent).toContain("Enter starts · Shift+Enter adds a line");
  });

  it("sends the goal to the Fleet's terminal with Start, then the field is gone and the keyboard stays in the panel", async () => {
    await show();
    await typeGoal("  Fix the login redirect  ");
    expect(start()!.disabled).toBe(false);
    await act(async () => start()!.click());
    await frames();
    // As the command bar writes to a Fleet: the text, to its terminal, trimmed.
    expect(sent).toEqual([{ nodeId: "chef", text: "Fix the login redirect" }]);
    expect(field()).toBeNull();
    // The goal is given: the Fleet is at work, the word its pill says.
    expect(statusText()).toContain("Working");
    expect(statusText()).not.toContain("Ready for a goal");
    expect(dotOf()).toBe("working");
    // The keyboard fell nowhere: a key typed next would reach the canvas.
    expect(document.activeElement).not.toBe(document.body);
    expect(host.contains(document.activeElement)).toBe(true);
  });

  it("sends on Enter, and adds a line on Shift+Enter", async () => {
    await show();
    await typeGoal("Audit the board");
    // Shift+Enter is the text area's own: nothing sent, the default kept.
    expect(await press("Enter", { shiftKey: true })).toBe(true);
    expect(sent).toEqual([]);
    expect(field()).not.toBeNull();
    // Enter sends and keeps the new line out of the text.
    expect(await press("Enter")).toBe(false);
    await frames();
    expect(sent).toEqual([{ nodeId: "chef", text: "Audit the board" }]);
    expect(field()).toBeNull();
  });

  it("sends a goal of several lines whole", async () => {
    await show();
    await typeGoal("Audit the board\n\nstart with the cards");
    await press("Enter");
    await frames();
    expect(sent).toEqual([{ nodeId: "chef", text: "Audit the board\n\nstart with the cards" }]);
  });

  it("refuses an empty goal: Start is off and Enter sends nothing", async () => {
    await show();
    expect(start()!.disabled).toBe(true);
    expect(await press("Enter")).toBe(false);
    await typeGoal("   \n  ");
    expect(start()!.disabled).toBe(true);
    await press("Enter");
    await frames();
    expect(sent).toEqual([]);
    expect(field()).not.toBeNull();
    expect(statusText()).toContain("Ready for a goal");
  });

  it("does not take Enter that picks an IME candidate", async () => {
    await show();
    await typeGoal("計画");
    await press("Enter", { isComposing: true });
    expect(sent).toEqual([]);
  });

  it("keeps its keys off the canvas", async () => {
    await show();
    const reached = vi.fn();
    host.parentElement!.addEventListener("keydown", reached);
    await typeGoal("abc");
    await press("Backspace");
    await press("Escape");
    host.parentElement!.removeEventListener("keydown", reached);
    expect(reached).not.toHaveBeenCalled();
  });
});

describe("a terminal that cannot take the goal", () => {
  it.each([
    ["still starting", { state: "starting" as const }, /starting agent skipped/],
    ["stopped", { state: "stopped" as const }, /stopped agent skipped/],
  ])("%s: nothing is typed, a toast says why, and the field keeps the text", async (_name, status, words) => {
    await show();
    terminalStatusStore.setState({ statuses: { chef: status } });
    await typeGoal("Fix the login");
    await press("Enter");
    await frames();
    expect(sent).toEqual([]);
    expect(vi.mocked(toast.warning).mock.calls.flat().join(" ")).toMatch(words);
    expect(field()!.value).toBe("Fix the login");
    expect(document.activeElement).toBe(field());
    expect(statusText()).toContain("Ready for a goal");
    // Started: the same field sends.
    terminalStatusStore.setState({ statuses: { chef: { state: "running" } } });
    await press("Enter");
    await frames();
    expect(sent).toEqual([{ nodeId: "chef", text: "Fix the login" }]);
    expect(field()).toBeNull();
  });

  it("waiting on a question of its own: the Enter would answer it, so nothing is typed", async () => {
    await show();
    await act(async () => agentActivityStore.setState({ activities: { chef: { activity: "waiting", since: Date.now() } } }));
    await typeGoal("Fix the login");
    await press("Enter");
    await frames();
    expect(sent).toEqual([]);
    expect(vi.mocked(toast.warning).mock.calls.flat().join(" ")).toMatch(/waiting/);
    expect(field()!.value).toBe("Fix the login");
  });
});

describe("while the Fleet works before any plan", () => {
  it("says Working and gives the field away at once, whoever gave the goal: one typed in its terminal too", async () => {
    await show();
    expect(field()).not.toBeNull();
    await working();
    expect(field()).toBeNull();
    expect(statusText()).toContain("Working");
    expect(dotOf()).toBe("working");
  });

  it("brings the field back when its turn is over with no plan: nothing stays Working", async () => {
    await show();
    await typeGoal("Fix the login");
    await press("Enter");
    await frames();
    await working();
    expect(field()).toBeNull();
    await idle();
    // The goal's send still holds the field for a moment; its time out, the Fleet's own state rules.
    await act(async () => markGoalSent("chef", Date.now() - SENT_MS - 1));
    expect(field()).not.toBeNull();
    expect(statusText()).toContain("Ready for a goal");
    expect(dotOf()).toBe("idle");
  });

  it("holds the field away only for a few seconds when the Fleet never starts: the send alone does not stick", async () => {
    await show();
    await act(async () => markGoalSent("chef", Date.now() - SENT_MS + 150));
    expect(field()).toBeNull();
    expect(statusText()).toContain("Working");
    await vi.waitFor(() => expect(field()).not.toBeNull(), { timeout: 2000 });
    expect(statusText()).toContain("Ready for a goal");
  });

  it("goes with the plan: its sent mark is forgotten, and a reopened Fleet asks again", async () => {
    await show();
    await typeGoal("Fix the login");
    await press("Enter");
    await frames();
    expect(goalStore.getState().at.chef).toBeDefined();
    await act(async () => setMission("chef", { state: "plan", plan: [{ title: "Login", brief: "b", agent: "Batman", budgetMin: 20 }] }));
    expect(goalStore.getState().at.chef).toBeUndefined();
    await act(async () => setMission("chef", { state: "redaction", plan: undefined, task: undefined }));
    expect(field()).not.toBeNull();
    expect(statusText()).toContain("Ready for a goal");
  });
});

describe("where the field shows", () => {
  it("is gone once the mission has its goal: a plan, a task, or the Fleet at work", async () => {
    await show();
    expect(field()).not.toBeNull();
    await act(async () => setMission("chef", { task: "Fix the login", state: "redaction" }));
    expect(field()).toBeNull();
    await act(async () => setMission("chef", { task: undefined, state: "redaction" }));
    expect(field()).not.toBeNull();
    await act(async () => setMission("chef", { state: "plan", plan: [{ title: "Login", brief: "b", agent: "Batman", budgetMin: 20 }] }));
    expect(field()).toBeNull();
    await act(async () => setMission("chef", { state: "en_cours", members: [] }));
    expect(field()).toBeNull();
    await act(async () => setMission("chef", { state: "terminee", summary: "Fini.", members: [] }));
    expect(field()).toBeNull();
  });

  it("gives way to a question the person answers first: the leftovers' ask", async () => {
    await show();
    await act(async () => leftoversStore.setState({ asks: { chef: oneLeftover } }));
    expect(field()).toBeNull();
    expect(statusText()).toContain("Leftovers to clean up · waiting for your answer");
    await act(async () => leftoversStore.setState({ asks: {} }));
    expect(field()).not.toBeNull();
  });

  it("is there on a night's setup too: its goal is typed the same way", async () => {
    await show({ overnight: true, budgetMin: 480 });
    expect(field()).not.toBeNull();
  });

  it("is not there on a Fleet that cannot start: its header's word stands, with no terminal to give a goal to", async () => {
    await show();
    await act(async () => terminalStatusStore.getState().set("chef", { state: "error", message: "no tools", kind: "toolsUnavailable" }));
    expect(field()).toBeNull();
    expect(statusText()).toContain("Tools unavailable");
    // Started again: the field is back.
    await act(async () => terminalStatusStore.getState().set("chef", { state: "running" }));
    expect(field()).not.toBeNull();
  });
});

describe("the keyboard", () => {
  it("is not taken by a Fleet the person is not at: a reload with several Fleets takes it from nobody", async () => {
    canvasStore.setState({ activeNode: null });
    await show();
    expect(field()).not.toBeNull();
    expect(document.activeElement).not.toBe(field());
  });

  it("is taken by a selected Fleet too", async () => {
    canvasStore.setState({ activeNode: null, view: { ...canvasStore.getState().view, selectedIds: ["chef"] } });
    await show();
    expect(document.activeElement).toBe(field());
    canvasStore.setState({ view: { ...canvasStore.getState().view, selectedIds: [] } });
  });

  it("is not taken from another field the person is typing in", async () => {
    const other = document.createElement("input");
    document.body.append(other);
    other.focus();
    await show();
    expect(document.activeElement).toBe(other);
    other.remove();
  });
});

describe("any CLI", () => {
  it.each(FLEET_CAPABLE)("gives the goal to a Fleet on %s the same way: the panel assumes no CLI", async (agent) => {
    await show(undefined, agent);
    expect(host.querySelector("[data-goal-field]")!.textContent ?? "").not.toMatch(/Claude|Codex|Gemini|Grok/);
    await typeGoal("Review the diff");
    await act(async () => start()!.click());
    await frames();
    expect(sent).toEqual([{ nodeId: "chef", text: "Review the diff" }]);
  });
});

describe("a proposed plan", () => {
  const plan = { state: "plan" as const, name: "Auth", task: "Add a login", plan: [{ title: "Routes", agent: "nouveau" as const, mission: "Add them", brief: "Add them", budgetMin: 30 }] };
  const stands = () => nodesStore.getState().nodes.chef!.payload as { mission: Mission };

  it("says how to change it, and Discard leaves the Fleet ready for a goal, its Undo bringing the plan back", async () => {
    await show(plan);
    expect(host.textContent).toContain(t.changePlan);
    await act(async () => host.querySelector<HTMLButtonElement>("[data-discard-plan]")!.click());
    expect(stands().mission).toMatchObject({ state: "redaction" });
    expect(stands().mission.plan).toBeUndefined();
    expect(field()).not.toBeNull();
    const [words, options] = vi.mocked(toast.success).mock.calls.at(-1)! as unknown as [string, { action: { onClick: () => void } }];
    expect(words).toBe("Plan discarded");
    await act(async () => options.action.onClick());
    expect(stands().mission).toMatchObject(plan);
  });
});
