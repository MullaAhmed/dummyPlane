// @vitest-environment happy-dom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { CLAUDE, GUARDED, LOGIN, PERMISSION, QUESTION, RULE } from "@/agents/dialogFixtures";
import { currentWaitingAgents } from "@/agents/waitingAgents";
import { freshText } from "@/nodes/terminal/registry";
import { agentActivityStore, personActivities, type AgentActivity } from "@/store/agentActivity";
import { deciderWaitsStore } from "@/store/deciderWaits";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspacesStore } from "@/store/workspaces";
import { handOver } from "./decider";
import { askedQuestion, deciderTakesTurn, DIALOG_SETTLE_MS, HOLD_CAP_MS, installAutonomy, resetDispatch, TURN_SETTLE_MS } from "./dispatch";

/**
 * The person is spared an autonomous agent's wait while the Decider has it, and told when it goes back to them
 * (`@/store/deciderWaits`). On 2026-12-17 Thor's question was recorded and notified, and the user taken to it, at once,
 * while the Decider was still being opened: the user answered first.
 */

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

const turnScreen = (words: string) => [`● ${words}`, "", `${"─".repeat(24)} Claude · demo ─`, "❯ ", RULE, "  ⏵⏵ auto mode on (shift+tab to cycle)"].join("\n");
const ASKING = turnScreen("The column is added.\n\nShould I run the migration now?");

let screens: Record<string, string> = {};
let clock = 0;
let off = () => {};

async function agent(id: string, extra: Record<string, unknown> = { autonomous: true }) {
  await nodesStore.getState().create(id, {
    workspaceId: "w1",
    kind: "terminal",
    payload: { title: id, name: id, agent: "claude", cwd: "C:/code", shell: "default", command: "", ...extra },
  } as never);
  terminalStatusStore.getState().set(id, { state: "running" });
}

function become(id: string, activity: AgentActivity["activity"]) {
  const since = ++clock;
  agentActivityStore.setState((s) => ({ activities: { ...s.activities, [id]: { activity, since } } }));
  return since;
}

/** What the person reads of `id`: its pill's activity, and whether it is listed as waiting. */
const shown = (id: string) => ({ activity: personActivities()[id]?.activity, deciding: personActivities()[id]?.deciding === true, listed: currentWaitingAgents().some((a) => a.id === id) });
const SPARED = { activity: "working", deciding: true, listed: false };
const TOLD = { activity: "waiting", deciding: false, listed: true };
/** The `back` handOver was given for its `n`th hand-over. */
const back = (n = 0) => vi.mocked(handOver).mock.calls[n][3]!;

beforeAll(() => {
  mockIPC(() => undefined);
  workspacesStore.setState({ activeId: "w1", workspaces: [{ id: "w1", projectId: "p1", name: "One", position: 0, pantheon: null, kind: "canvas", folder: null }] } as never);
});

beforeEach(() => {
  vi.useFakeTimers();
  screens = {};
  clock = 0;
  nodesStore.setState({ nodes: {} });
  agentActivityStore.setState({ activities: {}, under: {} });
  terminalStatusStore.setState({ statuses: {}, restarts: {} });
  vi.mocked(freshText).mockImplementation((id) => screens[id] ?? CLAUDE);
  vi.mocked(handOver).mockClear();
  off = installAutonomy();
});

afterEach(() => {
  off();
  resetDispatch();
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe("an autonomous agent's dialog", () => {
  it("is spared the user from its first moment, before its screen is even read", async () => {
    await agent("Thor");
    screens.Thor = QUESTION;
    become("Thor", "working");
    become("Thor", "waiting");
    expect(shown("Thor")).toEqual(SPARED);
    await vi.advanceTimersByTimeAsync(DIALOG_SETTLE_MS);
    expect(vi.mocked(handOver).mock.calls.map(([id]) => id)).toEqual(["Thor"]);
    expect(shown("Thor")).toEqual(SPARED);
  });

  it("stays the user's for an agent that is not autonomous", async () => {
    await agent("Odin", {});
    become("Odin", "waiting");
    expect(shown("Odin")).toEqual(TOLD);
  });

  it("goes back to the user when the Decider did not answer it", async () => {
    await agent("Thor");
    screens.Thor = PERMISSION;
    const since = become("Thor", "waiting");
    await vi.advanceTimersByTimeAsync(DIALOG_SETTLE_MS);
    back()();
    expect(shown("Thor")).toEqual(TOLD);
    expect(deciderWaitsStore.getState().released.Thor).toBe(since);
  });

  it("goes back to the user at once when it is theirs alone: a guard's prompt, a login", async () => {
    await agent("Thor");
    await agent("Loki");
    screens.Thor = GUARDED;
    screens.Loki = LOGIN;
    become("Thor", "waiting");
    become("Loki", "waiting");
    expect(shown("Thor")).toEqual(SPARED);
    await vi.advanceTimersByTimeAsync(DIALOG_SETTLE_MS);
    expect(handOver).not.toHaveBeenCalled();
    expect(shown("Thor")).toEqual(TOLD);
    expect(shown("Loki")).toEqual(TOLD);
  });

  it("goes back to the user after HOLD_CAP_MS, counted from the wait's start", async () => {
    await agent("Thor");
    screens.Thor = PERMISSION;
    become("Thor", "waiting");
    await vi.advanceTimersByTimeAsync(HOLD_CAP_MS - 1);
    expect(shown("Thor")).toEqual(SPARED);
    await vi.advanceTimersByTimeAsync(1);
    expect(shown("Thor")).toEqual(TOLD);
  });

  it("is the user's at once when the agent is switched off while it waits", async () => {
    await agent("Thor");
    become("Thor", "waiting");
    nodesStore.getState().update("Thor", { autonomous: undefined });
    expect(shown("Thor")).toEqual(TOLD);
  });

  it("takes a wait right after another as a new one: handed over and capped (a kept wait let go for its CLI's new one)", async () => {
    await agent("Thor");
    screens.Thor = PERMISSION;
    become("Thor", "waiting");
    await vi.advanceTimersByTimeAsync(DIALOG_SETTLE_MS);
    back()();
    const next = become("Thor", "waiting");
    expect(shown("Thor")).toEqual(SPARED);
    await vi.advanceTimersByTimeAsync(DIALOG_SETTLE_MS);
    expect(handOver).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(HOLD_CAP_MS);
    expect(deciderWaitsStore.getState().released.Thor).toBe(next);
  });

  it("forgets a wait handed back once it ends: the next wait is the Decider's again", async () => {
    await agent("Thor");
    screens.Thor = PERMISSION;
    become("Thor", "waiting");
    await vi.advanceTimersByTimeAsync(DIALOG_SETTLE_MS);
    back()();
    become("Thor", "working");
    expect(deciderWaitsStore.getState().released).toEqual({});
    become("Thor", "waiting");
    expect(shown("Thor")).toEqual(SPARED);
  });

  it("goes back for nothing once it has ended: an answer of the user's or the Decider's", async () => {
    await agent("Thor");
    screens.Thor = PERMISSION;
    become("Thor", "waiting");
    await vi.advanceTimersByTimeAsync(DIALOG_SETTLE_MS);
    become("Thor", "working");
    back()();
    expect(deciderWaitsStore.getState().released).toEqual({});
  });
});

describe("an autonomous agent's question at the end of its turn", () => {
  it("is the Decider's when the finish alert asks, even before the dispatch's own read: handed over once", async () => {
    await agent("Thor");
    screens.Thor = ASKING;
    become("Thor", "working");
    become("Thor", "idle");
    await vi.advanceTimersByTimeAsync(TURN_SETTLE_MS - 1);
    expect(deciderTakesTurn("Thor")).toBe(true);
    await vi.advanceTimersByTimeAsync(TURN_SETTLE_MS);
    expect(handOver).toHaveBeenCalledTimes(1);
  });

  it("is not the Decider's when the turn ends on a statement: the finish alert tells it as ever", async () => {
    await agent("Thor");
    screens.Thor = turnScreen("The column is added and the tests pass.");
    become("Thor", "working");
    become("Thor", "idle");
    await vi.advanceTimersByTimeAsync(TURN_SETTLE_MS);
    expect(deciderTakesTurn("Thor")).toBe(false);
  });

  it("goes back to the user, with its words, when the Decider leaves it", async () => {
    await agent("Thor");
    screens.Thor = ASKING;
    become("Thor", "working");
    const since = become("Thor", "idle");
    await vi.advanceTimersByTimeAsync(TURN_SETTLE_MS);
    back()();
    expect(deciderWaitsStore.getState().turnsBack.Thor).toEqual({ since, words: expect.stringContaining("Should I run the migration now?") });
    expect(askedQuestion("Thor")).toBeUndefined();
  });

  it("goes back to the user after HOLD_CAP_MS", async () => {
    await agent("Thor");
    screens.Thor = ASKING;
    become("Thor", "working");
    become("Thor", "idle");
    await vi.advanceTimersByTimeAsync(TURN_SETTLE_MS + HOLD_CAP_MS);
    expect(deciderWaitsStore.getState().turnsBack.Thor).toBeDefined();
  });

  it("is never read from a dialog left on the screen: a reply would be typed into it", async () => {
    await agent("Thor");
    screens.Thor = QUESTION;
    become("Thor", "working");
    become("Thor", "idle");
    await vi.advanceTimersByTimeAsync(TURN_SETTLE_MS);
    expect(handOver).not.toHaveBeenCalled();
  });
});
