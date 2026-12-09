// @vitest-environment happy-dom
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import type { KanbanPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { cardSnapshot, forgetCardSnapshots, missionCardChanged, missionCardUndone, taskOfCard } from "./boardEdits";
import { notify } from "./events";
import type { Member, Mission, QueuedTask, SubTask } from "./mission";
import { settleQueue } from "./queue";
import { setFleetClosed } from "./store";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/ipc/mission", () => ({ missionPrepare: vi.fn(), missionAddAgent: vi.fn(), missionMerge: vi.fn(), missionCommitShared: vi.fn(), missionCleanup: vi.fn(), missionDiscard: vi.fn(), missionRemoveAgent: vi.fn() }));
vi.mock("@/nodes/terminal/registry", () => ({ relaunchTerminal: vi.fn(), stopTerminal: vi.fn(), hasFocus: vi.fn(() => false), touchedAgo: vi.fn(() => Infinity), isLiveInRust: vi.fn(() => false), xtermOf: vi.fn(), quietFor: vi.fn(() => 0), typedAgo: vi.fn(() => Infinity), freshText: vi.fn(() => ""), markForAutostart: vi.fn() }));
vi.mock("@/agents/groups", () => ({ launchGroup: vi.fn(), closeGroup: vi.fn(), showGroups: vi.fn() }));
vi.mock("@/agents/terminals", () => ({ addTerminal: vi.fn(), removeNodes: vi.fn() }));
vi.mock("@/canvas/arrive", () => ({ showNode: vi.fn() }));
vi.mock("./events", () => ({ notify: vi.fn() }));

const task = (title: string, card?: string) => ({ title, brief: "", budgetMin: 10, ...(card ? { card } : {}) });
const member = (extra: Partial<Member> = {}) => ({ nodeId: "cyborg", name: "Cyborg", task: "Docs task", ...extra }) as Member;

/** The mission's plan holds c1 for Cyborg; its queue holds c2 (Login) and c4 (Tests); c3 is no task's. */
const mission = (extra: Partial<Mission> = {}): Mission => ({
  state: "en_cours",
  maxAgents: 2,
  members: [member()],
  manager: "boss",
  board: "b",
  plan: [{ ...task("Docs task", "c1"), agent: "cyborg" } as SubTask],
  queue: [task("Login task", "c2") as QueuedTask, task("Tests task", "c4") as QueuedTask],
  ...extra,
});

const freshBoard = (): KanbanPayload => ({
  columns: [
    { id: "todo", title: "To do", cardIds: ["c1", "c2", "c3", "c4"] },
    { id: "doing", title: "In progress", cardIds: [] },
    { id: "done", title: "Done", cardIds: [] },
  ],
  cards: {
    c1: { id: "c1", title: "Docs", notes: "", priority: "none" },
    c2: { id: "c2", title: "Login", notes: "", priority: "none" },
    c3: { id: "c3", title: "Odd job", notes: "", priority: "none" },
    c4: { id: "c4", title: "Tests", notes: "", priority: "none" },
  },
});

/** A change as a tool reports it, already written: the board before, and the card now where it went. */
const change = (cardId: string, verb: "added" | "moved" = "moved", extra: object = {}) => ({
  actorId: "batman",
  actor: "Batman",
  cardId,
  card: freshBoard().cards[cardId].title,
  verb,
  column: "Done",
  before: freshBoard(),
  ...extra,
});

const missionNow = () => (nodesStore.getState().nodes.chef as { payload: { mission: Mission } }).payload.mission;
const heard = () => vi.mocked(notify).mock.calls.map(([who, line]) => ({ who, line }));
const moveToDone = (cardId: string) => {
  const board = (nodesStore.getState().nodes.b as { payload: KanbanPayload }).payload;
  nodesStore.getState().update("b", { columns: board.columns.map((c) => ({ ...c, cardIds: c.id === "done" ? [...c.cardIds, cardId] : c.cardIds.filter((id) => id !== cardId) })) });
};

beforeAll(async () => {
  mockIPC(() => undefined);
  await nodesStore.getState().create("chef", { workspaceId: "w1", kind: "fleet", payload: { name: "Chef", mission: mission() } });
  await nodesStore.getState().create("b", { workspaceId: "w1", kind: "kanban", payload: freshBoard() });
});
beforeEach(() => {
  nodesStore.getState().update("chef", { mission: mission() });
  nodesStore.getState().update("b", freshBoard());
  setFleetClosed("chef", false);
  forgetCardSnapshots();
  vi.mocked(notify).mockClear();
});

describe("the task a card stands for", () => {
  it("is the plan's, held by the member that works on it", () => {
    expect(taskOfCard("chef", "c1")).toEqual({ title: "Docs task", waiting: false, holder: "Cyborg" });
  });

  it("is the queue's when the plan has none: still waiting", () => {
    expect(taskOfCard("chef", "c2")).toEqual({ title: "Login task", waiting: true });
  });

  it("is none for a card no task handles", () => {
    expect(taskOfCard("chef", "c3")).toBeNull();
  });

  it("is found by the plan before the queue, and names no holder that left or was handed the task", () => {
    nodesStore.getState().update("chef", { mission: mission({ queue: [task("Second", "c1") as QueuedTask], members: [member({ abandoned: true })] }) });
    expect(taskOfCard("chef", "c1")).toEqual({ title: "Docs task", waiting: false });
    nodesStore.getState().update("chef", { mission: mission({ members: [member({ handedTo: "robin" }), member({ nodeId: "robin", name: "Robin" })] }) });
    expect(taskOfCard("chef", "c1")).toEqual({ title: "Docs task", waiting: false, holder: "Robin" });
  });
});

describe("a card changed on a running mission's board", () => {
  it("tells the Manager in one line: the agent, the card, the task, and that nothing else changed", () => {
    expect(missionCardChanged("b", change("c1"))).toBe(true);
    expect(heard()).toHaveLength(1);
    const { who, line } = heard()[0];
    expect(who).toBe("boss");
    expect(line).toContain('Batman moved the card "Docs" to Done on your board.');
    expect(line).toContain('the task "Docs task", which Cyborg works on');
    expect(line).toContain("Nothing else changed");
    expect(line).not.toContain("\n");
  });

  it("tells the Fleet itself on a mission run the old way, but not of its own change", () => {
    nodesStore.getState().update("chef", { mission: mission({ manager: undefined }) });
    expect(missionCardChanged("b", change("c3"))).toBe(true);
    expect(heard().map((h) => h.who)).toEqual(["chef"]);
    vi.mocked(notify).mockClear();
    expect(missionCardChanged("b", change("c3", "moved", { actorId: "chef", actor: "Chef" }))).toBe(false);
    expect(heard()).toEqual([]);
  });

  it("leaves a board no mission runs alone: nobody is told, nothing kept", () => {
    expect(missionCardChanged("elsewhere", change("c2"))).toBe(false);
    nodesStore.getState().update("chef", { mission: mission({ state: "terminee" }) });
    expect(missionCardChanged("b", change("c2"))).toBe(false);
    nodesStore.getState().update("chef", { mission: mission() });
    setFleetClosed("chef", true);
    expect(missionCardChanged("b", change("c2"))).toBe(false);
    expect(heard()).toEqual([]);
    expect(cardSnapshot("c2")).toBeUndefined();
  });

  it("keeps a waiting task's card and the task, so that a drop of the queue can be undone", () => {
    // As a tool does it: the card is written, then the Manager's change is told, and the queue lets the task go later.
    moveToDone("c2");
    missionCardChanged("b", change("c2"));
    settleQueue("chef");
    expect(missionNow().queue?.map((queued) => queued.title)).toEqual(["Tests task"]);
    expect(cardSnapshot("c2")).toMatchObject({
      fleetId: "chef",
      boardId: "b",
      card: { id: "c2", title: "Login" },
      columnId: "todo",
      index: 1,
      waiting: [{ title: "Login task", card: "c2" }],
    });
  });

  it("warns that the queue will drop a waiting task whose card stands in Done now", () => {
    moveToDone("c2");
    missionCardChanged("b", change("c2"));
    expect(heard()[0].line).toContain('the task "Login task", which still waits in the queue');
    expect(heard()[0].line).toContain("the queue drops that task");
    vi.mocked(notify).mockClear();
    missionCardChanged("b", change("c4", "moved", { column: "In progress" }));
    expect(heard()[0].line).not.toContain("drops");
  });

  it("keeps the tasks of an earlier change when a later one finds the queue without them", () => {
    missionCardChanged("b", change("c2"));
    moveToDone("c2");
    settleQueue("chef");
    missionCardChanged("b", change("c2", "moved", { before: (nodesStore.getState().nodes.b as { payload: KanbanPayload }).payload }));
    expect(cardSnapshot("c2")?.waiting.map((queued) => queued.title)).toEqual(["Login task"]);
    expect(cardSnapshot("c2")).toMatchObject({ columnId: "done", index: 0 });
  });

  it("keeps nothing for a card just added, and says no task handles it", () => {
    expect(missionCardChanged("b", change("c3", "added", { before: { ...freshBoard(), cards: {}, columns: freshBoard().columns.map((c) => ({ ...c, cardIds: [] })) } }))).toBe(true);
    expect(cardSnapshot("c3")).toBeUndefined();
    expect(heard()[0].line).toContain('Batman added the card "Odd job" to Done on your board.');
    expect(heard()[0].line).toContain("No task of the mission handles that card.");
  });

  it("forgets what was kept for one mission, or for all", () => {
    missionCardChanged("b", change("c1"));
    missionCardChanged("b", change("c2"));
    forgetCardSnapshots("other");
    expect(cardSnapshot("c1")).toBeDefined();
    forgetCardSnapshots("chef");
    expect(cardSnapshot("c1")).toBeUndefined();
    expect(cardSnapshot("c2")).toBeUndefined();
  });
});

describe("a change the user undid", () => {
  it("is told to the Manager in one line, with the task", () => {
    expect(missionCardUndone("b", { actorId: "batman", actor: "Batman", card: "Docs", cardId: "c1" })).toBe(true);
    expect(heard()).toEqual([{ who: "boss", line: 'The user undid Batman\'s change to the card "Docs" (task "Docs task"): it is as it was before.' }]);
  });

  it("says the task left the queue meanwhile when its card was in Done: the card is back, the task is not", () => {
    moveToDone("c2");
    missionCardChanged("b", change("c2"));
    settleQueue("chef");
    expect(taskOfCard("chef", "c2")).toBeNull();
    vi.mocked(notify).mockClear();
    expect(missionCardUndone("b", { actorId: "batman", actor: "Batman", card: "Login", cardId: "c2" })).toBe(true);
    expect(heard()[0].line).toContain('its task "Login task" left the queue meanwhile');
    expect(heard()[0].line).toContain("put it back in the queue");
  });

  it("is left unsaid on a board no mission runs any more", () => {
    nodesStore.getState().update("chef", { mission: mission({ state: "terminee" }) });
    expect(missionCardUndone("b", { actorId: "batman", actor: "Batman", card: "Docs", cardId: "c1" })).toBe(false);
    expect(heard()).toEqual([]);
  });
});
