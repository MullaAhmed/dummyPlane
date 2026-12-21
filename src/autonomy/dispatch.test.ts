// @vitest-environment happy-dom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { CLAUDE, GUARDED, LOGIN, PERMISSION, RULE } from "@/agents/dialogFixtures";
import { trackInput } from "@/nodes/terminal/draft";
import { freshText } from "@/nodes/terminal/registry";
import { agentActivityStore, type AgentActivity } from "@/store/agentActivity";
import { deciderWaitsStore } from "@/store/deciderWaits";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspacesStore } from "@/store/workspaces";
import { handOver } from "./decider";
import {
  answerQuestion,
  askedQuestion,
  deciderTakesTurn,
  DIALOG_SETTLE_MS,
  HOLD_CAP_MS,
  installAutonomy,
  MAX_TURN_QUESTIONS,
  noticeRefusal,
  REFUSAL_WINDOW_MS,
  resetDispatch,
  SAME_QUESTION_LIMIT,
  TURN_SETTLE_MS,
  TURN_WINDOW_MS,
} from "./dispatch";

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

/** A Claude screen at its prompt, under a last message that says `words`. */
const turnScreen = (words: string) => [`● ${words}`, "", `${"─".repeat(24)} Claude · demo ─`, "❯ ", RULE, "  ⏵⏵ auto mode on (shift+tab to cycle)"].join("\n");
const ASKING = turnScreen("The column is added.\n\nShould I run the migration now?");

let screens: Record<string, string> = {};
let clock = 0;
let off = () => {};

const create = (id: string, extra: Record<string, unknown> = {}) =>
  nodesStore.getState().create(id, {
    workspaceId: "w1",
    kind: "terminal",
    payload: { title: id, name: id, agent: "claude", cwd: "C:/code", shell: "default", command: "", ...extra },
  } as never);

const agent = async (id: string, extra: Record<string, unknown> = { autonomous: true }) => {
  await create(id, extra);
  terminalStatusStore.getState().set(id, { state: "running" });
};

/** A transition of `id`'s activity, dated after every one before it. */
function become(id: string, activity: AgentActivity["activity"]) {
  const since = ++clock;
  agentActivityStore.setState((s) => ({ activities: { ...s.activities, [id]: { activity, since } } }));
  return since;
}

/** The same wait said again: a new object with the same date. */
const again = (id: string) =>
  agentActivityStore.setState((s) => ({ activities: { ...s.activities, [id]: { ...s.activities[id], message: "again" } } }));

/** The agent works, then waits on what `screen` shows, long enough for it to be read. */
async function waitsOn(id: string, screen: string) {
  screens[id] = screen;
  become(id, "working");
  become(id, "waiting");
  await vi.advanceTimersByTimeAsync(DIALOG_SETTLE_MS);
}

/** The agent works, then ends its turn on what `screen` shows, long enough for the turn to count as over. */
async function endsTurn(id: string, screen: string) {
  screens[id] = screen;
  become(id, "working");
  const since = become(id, "idle");
  await vi.advanceTimersByTimeAsync(TURN_SETTLE_MS);
  return since;
}

const handed = () => vi.mocked(handOver).mock.calls.map(([id]) => id);

beforeAll(() => {
  mockIPC(() => undefined);
  workspacesStore.setState({ activeId: "w1" });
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

describe("a dialog", () => {
  it("hands a dialog of an autonomous agent over once, after it had time to be drawn", async () => {
    await agent("Thor");
    screens.Thor = PERMISSION;
    become("Thor", "working");
    become("Thor", "waiting");
    await vi.advanceTimersByTimeAsync(DIALOG_SETTLE_MS - 1);
    expect(handOver).not.toHaveBeenCalled();
    again("Thor");
    await vi.advanceTimersByTimeAsync(1);
    expect(handed()).toEqual(["Thor"]);
    expect(vi.mocked(handOver).mock.calls[0][1]).toContain("Thor is waiting (");

    // Neither the same wait said again nor the switch flipped hands it over a second time.
    again("Thor");
    nodesStore.getState().update("Thor", { autonomous: undefined });
    nodesStore.getState().update("Thor", { autonomous: true });
    await vi.advanceTimersByTimeAsync(DIALOG_SETTLE_MS * 2);
    expect(handOver).toHaveBeenCalledTimes(1);
  });

  it("never hands over a prompt the guard raised", async () => {
    await agent("Thor");
    await waitsOn("Thor", GUARDED);
    expect(handOver).not.toHaveBeenCalled();
  });

  it("never hands over a login", async () => {
    await agent("Thor");
    await waitsOn("Thor", LOGIN);
    expect(handOver).not.toHaveBeenCalled();
  });

  it("never hands over the dialog of an agent that is not autonomous", async () => {
    await agent("Thor", {});
    await waitsOn("Thor", PERMISSION);
    expect(handOver).not.toHaveBeenCalled();
  });

  it("drops a wait that ends before its screen is read", async () => {
    await agent("Thor");
    screens.Thor = PERMISSION;
    become("Thor", "working");
    become("Thor", "waiting");
    await vi.advanceTimersByTimeAsync(DIALOG_SETTLE_MS - 1);
    become("Thor", "working");
    await vi.advanceTimersByTimeAsync(DIALOG_SETTLE_MS);
    expect(handOver).not.toHaveBeenCalled();
  });

  it("hands over the wait of an agent switched on while it already waits", async () => {
    await agent("Thor", {});
    await waitsOn("Thor", PERMISSION);
    expect(handOver).not.toHaveBeenCalled();
    nodesStore.getState().update("Thor", { autonomous: true });
    await vi.advanceTimersByTimeAsync(DIALOG_SETTLE_MS);
    expect(handed()).toEqual(["Thor"]);
  });

  it("hands over the wait standing when it starts", async () => {
    off();
    await agent("Thor");
    screens.Thor = PERMISSION;
    become("Thor", "waiting");
    off = installAutonomy();
    await vi.advanceTimersByTimeAsync(DIALOG_SETTLE_MS);
    expect(handed()).toEqual(["Thor"]);
  });

  it("says the wait stands until the agent works again", async () => {
    await agent("Thor");
    await waitsOn("Thor", PERMISSION);
    const stands = vi.mocked(handOver).mock.calls[0][2];
    expect(stands()).toBe(true);
    become("Thor", "working");
    expect(stands()).toBe(false);
  });
});

describe("a question at the end of a turn", () => {
  it("is handed over once the turn has lasted over", async () => {
    await agent("Thor");
    screens.Thor = ASKING;
    become("Thor", "working");
    const since = become("Thor", "idle");
    await vi.advanceTimersByTimeAsync(TURN_SETTLE_MS - 1);
    expect(handOver).not.toHaveBeenCalled();
    expect(askedQuestion("Thor")).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(handed()).toEqual(["Thor"]);
    expect(vi.mocked(handOver).mock.calls[0][1]).toContain("Thor ended its turn asking:");
    expect(vi.mocked(handOver).mock.calls[0][1]).toContain("Should I run the migration now?");
    expect(askedQuestion("Thor")).toBe(since);
    const stands = vi.mocked(handOver).mock.calls[0][2];
    expect(stands()).toBe(true);
    become("Thor", "working");
    expect(stands()).toBe(false);
    expect(askedQuestion("Thor")).toBeUndefined();
  });

  it("is not handed over when the turn ends on a statement", async () => {
    await agent("Thor");
    await endsTurn("Thor", turnScreen("Done. All tests pass."));
    expect(handOver).not.toHaveBeenCalled();
  });

  it("is not handed over when it only offers more help", async () => {
    await agent("Thor");
    await endsTurn("Thor", turnScreen("Done. All tests pass.\n\nAnything else?"));
    expect(handOver).not.toHaveBeenCalled();
  });

  it("is not handed over for a sub-agent, whose parent reads its report", async () => {
    await agent("Loki", { autonomous: true, spawnedBy: "Thor" });
    await endsTurn("Loki", ASKING);
    expect(handOver).not.toHaveBeenCalled();
  });

  it("is not handed over for an agent that is not autonomous", async () => {
    await agent("Thor", {});
    await endsTurn("Thor", ASKING);
    expect(handOver).not.toHaveBeenCalled();
  });

});

/** A turn ending on a question of its own, the `n`th: an agent that goes on with its work. */
const step = (n: number) => turnScreen(`Step ${n} is in.\n\nShould I start step ${n + 1}?`);

describe("many questions of the end of a turn", () => {
  it("are all the Decider's while the agent asks new ones", async () => {
    await agent("Thor");
    for (let i = 1; i <= 12; i++) {
      await endsTurn("Thor", step(i));
      answerQuestion("Thor");
    }
    expect(handOver).toHaveBeenCalledTimes(12);
  });

  it("stay the Decider's when one is only said again, not yet answered", async () => {
    await agent("Thor");
    for (let i = 0; i < 6; i++) await endsTurn("Thor", ASKING);
    expect(handOver).toHaveBeenCalledTimes(6);
    // Each hand-over replaces the one before: only the newest line still stands.
    expect(vi.mocked(handOver).mock.calls.map((call) => call[2]())).toEqual([false, false, false, false, false, true]);
  });

  it("go to the user once the same one was answered twice and is asked a third time", async () => {
    await agent("Thor");
    await agent("Odin");
    for (let i = 0; i < SAME_QUESTION_LIMIT - 1; i++) {
      await endsTurn("Thor", ASKING);
      answerQuestion("Thor");
    }
    // Other words around it and another wrapping make no other question.
    await endsTurn("Thor", turnScreen("Still waiting on this.\n\nThe column is added.\n\nshould I run the\n  migration now?"));
    expect(handOver).toHaveBeenCalledTimes(SAME_QUESTION_LIMIT - 1);
    expect(askedQuestion("Thor")).toBeUndefined();
    // Another question of its own is the Decider's, and so is another agent's same one.
    await endsTurn("Thor", step(1));
    await endsTurn("Odin", ASKING);
    expect(handOver).toHaveBeenCalledTimes(SAME_QUESTION_LIMIT + 1);
  });

  it("tells apart two questions that close on the same line", async () => {
    await agent("Thor");
    const closing = (items: string) => turnScreen(`${items}\n\nDo you agree with all three?`);
    for (let i = 0; i < SAME_QUESTION_LIMIT - 1; i++) {
      await endsTurn("Thor", closing("The delete rules: ask, refuse, log."));
      answerQuestion("Thor");
    }
    await endsTurn("Thor", closing("The engine, the look and the screens."));
    expect(handOver).toHaveBeenCalledTimes(SAME_QUESTION_LIMIT);
  });

  it("tell the user when they stop, with the question's words, once however long the turn", async () => {
    await agent("Thor");
    for (let i = 0; i < SAME_QUESTION_LIMIT - 1; i++) {
      await endsTurn("Thor", ASKING);
      answerQuestion("Thor");
    }
    const since = await endsTurn("Thor", ASKING);
    expect(handOver).toHaveBeenCalledTimes(SAME_QUESTION_LIMIT - 1);
    // The release is what alerts (`@/shell/finishAlert`), with the words; the turn's own alert, whatever it worked, says nothing.
    expect(deciderWaitsStore.getState().turnsBack.Thor).toEqual({ since, words: expect.stringContaining("run the migration now") });
    expect(deciderTakesTurn("Thor")).toBe(true);
    expect(askedQuestion("Thor")).toBeUndefined();
    // The next turn is its own again.
    become("Thor", "working");
    expect(deciderTakesTurn("Thor")).toBe(false);
  });

  it("tell the user at the last stop too, whatever the questions' words", async () => {
    await agent("Thor");
    for (let i = 1; i <= MAX_TURN_QUESTIONS; i++) await endsTurn("Thor", step(i));
    const since = await endsTurn("Thor", step(99));
    expect(handOver).toHaveBeenCalledTimes(MAX_TURN_QUESTIONS);
    expect(deciderWaitsStore.getState().turnsBack.Thor?.since).toBe(since);
    expect(deciderTakesTurn("Thor")).toBe(true);
  });

  it("counts one the Decider gave back as it counts one it answered", async () => {
    await agent("Thor");
    for (let i = 0; i < SAME_QUESTION_LIMIT - 1; i++) {
      await endsTurn("Thor", ASKING);
      vi.mocked(handOver).mock.lastCall?.[3]?.();
    }
    await endsTurn("Thor", ASKING);
    expect(handOver).toHaveBeenCalledTimes(SAME_QUESTION_LIMIT - 1);
  });

  it(`stop at ${MAX_TURN_QUESTIONS} in the window however they are worded, and start again after it`, async () => {
    await agent("Thor");
    for (let i = 1; i <= MAX_TURN_QUESTIONS + 1; i++) await endsTurn("Thor", step(i));
    expect(handOver).toHaveBeenCalledTimes(MAX_TURN_QUESTIONS);
    vi.advanceTimersByTime(TURN_WINDOW_MS);
    await endsTurn("Thor", step(99));
    expect(handOver).toHaveBeenCalledTimes(MAX_TURN_QUESTIONS + 1);
  });
});

/** A turn that ends without asking anew: a message woke it, say. */
const STILL = turnScreen("Noted. The chat list questions are still open for the Decider.");

describe("a question a later turn leaves unanswered", () => {
  it("goes to the Decider again, and a reply answers it on the newer rest", async () => {
    await agent("Thor");
    await endsTurn("Thor", ASKING);
    const first = vi.mocked(handOver).mock.calls[0][2];
    become("Thor", "working");
    // A reply now is refused: the agent works.
    expect(askedQuestion("Thor")).toBeUndefined();
    const since = await endsTurn("Thor", STILL);
    expect(handOver).toHaveBeenCalledTimes(2);
    const line = vi.mocked(handOver).mock.calls[1][1];
    expect(line).toContain("Thor took another turn since it asked:");
    expect(line).toContain("Should I run the migration now?");
    // A message from its parent, its Manager or a linked agent may have answered it: never "nobody has".
    expect(line).not.toMatch(/nobody has answered/i);
    expect(line).toContain("may have been answered meanwhile, by the user or by a message from another agent");
    expect(line).toContain("only if the question still stands open there");
    expect(askedQuestion("Thor")).toBe(since);
    expect(first()).toBe(false);
    expect(vi.mocked(handOver).mock.calls[1][2]()).toBe(true);
  });

  it("is taken as the finish alert asks, before the turn's own read", async () => {
    await agent("Thor");
    await endsTurn("Thor", ASKING);
    screens.Thor = STILL;
    become("Thor", "working");
    become("Thor", "idle");
    expect(deciderTakesTurn("Thor")).toBe(true);
  });

  it("is dropped once the user wrote to the agent", async () => {
    await agent("Thor");
    await endsTurn("Thor", ASKING);
    trackInput("Thor", "not yet");
    trackInput("Thor", "\r");
    await endsTurn("Thor", STILL);
    expect(handOver).toHaveBeenCalledTimes(1);
  });

  it("is dropped once the user sent the line their CLI suggested, which writes no draft", async () => {
    await agent("Thor");
    await endsTurn("Thor", ASKING);
    trackInput("Thor", "\t");
    trackInput("Thor", "\x1b[C");
    trackInput("Thor", "\r");
    await endsTurn("Thor", STILL);
    expect(handOver).toHaveBeenCalledTimes(1);
  });

  it("goes back to the user HOLD_CAP_MS after it was first handed over, however often the agent wakes", async () => {
    await agent("Thor");
    await endsTurn("Thor", ASKING);
    await vi.advanceTimersByTimeAsync(HOLD_CAP_MS / 2);
    await endsTurn("Thor", STILL);
    expect(deciderWaitsStore.getState().turnsBack.Thor).toBeUndefined();
    await vi.advanceTimersByTimeAsync(HOLD_CAP_MS / 2);
    expect(deciderWaitsStore.getState().turnsBack.Thor?.words).toContain("run the migration");
  });

  it("goes back at once, told once, when a turn ends after its time with the Decider has run out", async () => {
    await agent("Thor");
    await endsTurn("Thor", ASKING);
    become("Thor", "working");
    await vi.advanceTimersByTimeAsync(HOLD_CAP_MS);
    const since = await endsTurn("Thor", STILL);
    expect(handOver).toHaveBeenCalledTimes(1);
    expect(deciderWaitsStore.getState().turnsBack.Thor?.since).toBe(since);
    expect(deciderTakesTurn("Thor")).toBe(true);
  });

  it("is dropped once it went back to the user", async () => {
    await agent("Thor");
    await endsTurn("Thor", ASKING);
    vi.mocked(handOver).mock.calls[0][3]?.();
    await endsTurn("Thor", STILL);
    expect(handOver).toHaveBeenCalledTimes(1);
  });

  it("is forgotten when the agent is switched off", async () => {
    await agent("Thor");
    await endsTurn("Thor", ASKING);
    nodesStore.getState().update("Thor", { autonomous: undefined });
    screens.Thor = STILL;
    become("Thor", "working");
    become("Thor", "idle");
    nodesStore.getState().update("Thor", { autonomous: true });
    await vi.advanceTimersByTimeAsync(TURN_SETTLE_MS);
    expect(handOver).toHaveBeenCalledTimes(1);
  });
});

describe("the rest a Decider's No brought an agent to", () => {
  it("is handed back once, whatever the screen says, for one reply", async () => {
    await agent("Thor");
    noticeRefusal("Thor", Date.now());
    const since = await endsTurn("Thor", turnScreen("Interrupted · What should Claude do instead?"));
    expect(handed()).toEqual(["Thor"]);
    expect(vi.mocked(handOver).mock.calls[0][1]).toContain("Thor stopped after your No to its request");
    expect(askedQuestion("Thor")).toBe(since);
    // The next rest, on a statement, is the agent's own again: nothing is handed over.
    await endsTurn("Thor", turnScreen("Done. All tests pass."));
    expect(handed()).toEqual(["Thor"]);
  });

  it("is handed back for a sub-agent too: the stop is the Decider's, not news for its parent", async () => {
    await agent("Loki", { autonomous: true, spawnedBy: "Thor" });
    noticeRefusal("Loki", Date.now());
    await endsTurn("Loki", turnScreen("Interrupted"));
    expect(handed()).toEqual(["Loki"]);
  });

  it("is no longer the refusal's once its window has passed", async () => {
    await agent("Thor");
    noticeRefusal("Thor", Date.now() - REFUSAL_WINDOW_MS);
    await endsTurn("Thor", turnScreen("Done. All tests pass."));
    expect(handOver).not.toHaveBeenCalled();
  });
});
