// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { agentChanged } from "@/agents/agentChanges";
import { pauseAgents } from "@/agents/broadcast";
import { removeCardUndoable, removeColumnUndoable } from "@/kanban/undoable";
import { activeCount } from "@/mission/active";
import { forgetCardSnapshots, missionCardChanged, missionColumnChanged, taskOfCard } from "@/mission/boardEdits";
import { NEW_MISSION, type Member, type Mission } from "@/mission/mission";
import { pumpQueue, settleQueue } from "@/mission/queue";
import { missionOf, setFleetClosed, setMission } from "@/mission/store";
import { waitState } from "@/mission/waits";
import { stopTerminal } from "@/nodes/terminal/registry";
import { removeCard } from "@/kanban/board";
import type { KanbanPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { isRunning, terminalStatusStore } from "@/store/terminalStatus";
import { workspacesStore } from "@/store/workspaces";
import { recordMemberReport } from "./agentTools";
import { fleetTool, managerTool, managerTools } from "./fleetTools";
import { editMessages } from "./editMessages";
import { messages } from "@/i18n";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }));
vi.mock("@/nodes/terminal/registry", () => ({
  relaunchTerminal: vi.fn(),
  // A stop asks the process to end: its status flips only once it has (never here), so a seat must not wait for it.
  stopTerminal: vi.fn(),
  terminalText: vi.fn(),
  quietFor: vi.fn(() => 0),
  typedAgo: vi.fn(() => Infinity),
  freshText: vi.fn(() => ""),
  markForAutostart: vi.fn(),
  isLiveInRust: vi.fn(() => false),
  xtermOf: vi.fn(),
  hasFocus: vi.fn(() => false),
  touchedAgo: vi.fn(() => Infinity),
}));
vi.mock("@/agents/broadcast", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/agents/broadcast")>()), pauseAgents: vi.fn(() => Promise.resolve(1)) }));
vi.mock("@/agents/agentChanges", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/agents/agentChanges")>()), agentChanged: vi.fn() }));
vi.mock("@/mission/events", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/mission/events")>()), notify: vi.fn() }));
vi.mock("@/mission/queue", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/mission/queue")>()), pumpQueue: vi.fn(() => Promise.resolve()) }));

const textOf = (result: { content: { text: string }[] }) => result.content[0].text;
const terminal = (name: string, extra: Record<string, unknown> = {}) => ({ title: name, name, agent: "claude" as const, cwd: `C:/w/${name.toLowerCase()}`, shell: "default" as const, command: "", ...extra });
const member = (nodeId: string, name: string, task: string, extra: Partial<Member> = {}): Member => ({
  nodeId, name, task, budgetMin: 10, linked: false, branch: `dummyplane/auth-${nodeId}`, worktree: `C:/w/${name.toLowerCase()}`, sentAt: 1, ...extra,
});

/** Robin holds Login (card c1, In progress); Docs (c2) and Tests (c3) wait in the queue, their cards in To do. */
const mission = (extra: Partial<Mission> = {}): Mission => ({
  ...NEW_MISSION,
  state: "en_cours",
  name: "Auth",
  maxAgents: 2,
  manager: "boss",
  board: "b",
  project: "C:/code/proj",
  startedAt: Date.now() - 60_000,
  plan: [{ title: "Login", brief: "log in", agent: "Robin", budgetMin: 10, card: "c1" }],
  queue: [
    { title: "Docs", brief: "write docs", budgetMin: 10, card: "c2" },
    { title: "Tests", brief: "write tests", budgetMin: 10, card: "c3" },
  ],
  members: [member("robin", "Robin", "Login")],
  ...extra,
});

const freshBoard = (): KanbanPayload => ({
  columns: [
    { id: "todo", title: "To do", cardIds: ["c2", "c3"] },
    { id: "doing", title: "In progress", cardIds: ["c1"] },
    { id: "done", title: "Done", cardIds: [] },
  ],
  cards: {
    c1: { id: "c1", title: "Login", notes: "", priority: "none", agent: "Robin" },
    c2: { id: "c2", title: "Docs", notes: "", priority: "none" },
    c3: { id: "c3", title: "Tests", notes: "", priority: "none" },
  },
});

const missionNow = () => missionOf(nodesStore.getState().nodes.chef)!;
const boardNow = () => (nodesStore.getState().nodes.b as { payload: KanbanPayload }).payload;
const column = (id: string) => boardNow().columns.find((c) => c.id === id)!.cardIds;
const notices = () => vi.mocked(agentChanged).mock.calls.map(([change]) => change);
const robin = () => missionNow().members.find((m) => m.name === "Robin")!;

/** Batman, wired to the board, moved a card to a column: written, then told as the board tools tell it. */
function agentMoves(cardId: string, to: string) {
  const before = boardNow();
  nodesStore.getState().update("b", { columns: before.columns.map((c) => ({ ...c, cardIds: c.id === to ? [...c.cardIds.filter((id) => id !== cardId), cardId] : c.cardIds.filter((id) => id !== cardId) })) });
  missionCardChanged("b", { actorId: "batman", actor: "Batman", cardId, card: before.cards[cardId].title, verb: "moved", column: to, before });
}

/** Batman deleted a card, as delete_board_card does. */
function agentDeletes(cardId: string) {
  const removed = removeCardUndoable("b", cardId)!;
  missionCardChanged("b", { actorId: "batman", actor: "Batman", cardId, card: removed.card.title, verb: "deleted", column: removed.column.title, before: removed.before });
}

beforeEach(async () => {
  mockIPC(() => undefined);
  vi.clearAllMocks();
  forgetCardSnapshots();
  setFleetClosed("chef", false);
  workspacesStore.setState({ activeId: "w1" });
  await nodesStore.getState().create("boss", { workspaceId: "w1", kind: "terminal", payload: terminal("Manager", { role: "manager", fleet: "chef" }) });
  await nodesStore.getState().create("robin", { workspaceId: "w1", kind: "terminal", payload: terminal("Robin", { spawnedBy: "boss" }) });
  await nodesStore.getState().create("chef", { workspaceId: "w1", kind: "fleet", payload: { name: "Chef", session: terminal("Chef", { role: "orchestrator" }), mission: mission() } });
  await nodesStore.getState().create("b", { workspaceId: "w1", kind: "kanban", payload: freshBoard() });
  nodesStore.getState().update("chef", { mission: mission() });
  nodesStore.getState().update("b", freshBoard());
  nodesStore.getState().update("robin", { stoppedFinished: undefined });
  for (const id of ["chef", "boss", "robin"]) terminalStatusStore.getState().set(id, { state: "running" });
});

describe("the Manager decides: requeue_task, drop_task, restore_board_card (A5.7)", () => {
  it("are the Manager's alone, each with its one argument", async () => {
    const specs = managerTools().filter((spec) => ["requeue_task", "drop_task", "restore_board_card"].includes(spec.name));
    expect(specs.map((spec) => [spec.name, (spec.inputSchema as { required?: string[] }).required])).toEqual([
      ["requeue_task", ["task"]],
      ["drop_task", ["task"]],
      ["restore_board_card", ["card"]],
    ]);
    for (const name of ["requeue_task", "drop_task", "restore_board_card"]) expect(textOf(await fleetTool("chef", name, { task: "Login", card: "c1" }))).toBe("This tool is for a mission's Manager.");
    expect(missionNow().queue?.map((q) => q.title)).toEqual(["Docs", "Tests"]);
  });

  it("re-queues a held task: its agent is stopped and abandoned, the task is first, its card tops To do with its chip cleared", async () => {
    const result = await managerTool("boss", "requeue_task", { task: "login" });
    expect(result.isError).not.toBe(true);
    expect(textOf(result)).toBe(
      '"Login" is back in the queue, first in line: dummyPlane starts a new agent on it as soon as a seat is free. Robin was stopped and left the task: its branch and worktree stay, and it takes no other task. Its card "Login" stands at the top of To do, its agent chip cleared.',
    );
    // Interrupted, then stopped as dummyPlane stops a finished agent: its exit is no crash.
    expect(vi.mocked(pauseAgents).mock.calls[0][0]).toEqual(["robin"]);
    expect(vi.mocked(stopTerminal).mock.calls.map(([id]) => id)).toEqual(["robin"]);
    expect(nodesStore.getState().nodes.robin.payload).toMatchObject({ stoppedFinished: true });
    expect(robin()).toMatchObject({ abandoned: true, branch: "dummyplane/auth-robin", worktree: "C:/w/robin" });
    expect(missionNow().queue?.map((q) => [q.title, q.card])).toEqual([["Login", "c1"], ["Docs", "c2"], ["Tests", "c3"]]);
    expect(column("todo")).toEqual(["c1", "c2", "c3"]);
    expect(boardNow().cards.c1).toEqual({ id: "c1", title: "Login", notes: "", priority: "none" });
    // Its seat is free at once, its process still ending: the queue may start a new agent on it.
    expect(isRunning("robin")).toBe(true);
    expect(activeCount("chef", missionNow())).toBe(0);
    expect(vi.mocked(pumpQueue)).toHaveBeenCalledWith("chef");
    // The card is the waiting task's now, and a task waiting for Login waits for a queued task, not one left.
    expect(taskOfCard("chef", "c1")).toEqual({ title: "Login", waiting: true });
    expect(waitState(missionNow(), "Login")).toBe("queued");
    expect(notices()).toEqual([{ agentId: "boss", workspaceId: "w1", nodeId: "b", text: { who: "Manager", what: "Login", did: "re-queued it, stopped Robin" } }]);
  });

  it("re-queues a task the queue dropped once an agent moved its card to Done, and takes the card out of Done first", async () => {
    agentMoves("c2", "done");
    settleQueue("chef");
    expect(missionNow().queue?.map((q) => q.title)).toEqual(["Tests"]);
    const result = await managerTool("boss", "requeue_task", { task: "Docs" });
    expect(textOf(result)).toContain('"Docs" is back in the queue, first in line');
    expect(textOf(result)).not.toContain("stopped");
    expect(missionNow().queue?.map((q) => [q.title, q.card, q.brief])).toEqual([["Docs", "c2", "write docs"], ["Tests", "c3", "write tests"]]);
    expect(column("todo")).toEqual(["c2", "c3"]);
    expect(column("done")).toEqual([]);
    // Out of Done, it stays: the queue's next settle keeps it.
    settleQueue("chef");
    expect(missionNow().queue?.map((q) => q.title)).toEqual(["Docs", "Tests"]);
    expect(vi.mocked(stopTerminal)).not.toHaveBeenCalled();
    expect(notices().map((n) => n.text)).toEqual([{ who: "Manager", what: "Docs", did: "re-queued it" }]);
  });

  it("re-queues a held task whose card an agent deleted: the card comes back with its id, at the top of To do", async () => {
    agentDeletes("c1");
    const result = await managerTool("boss", "requeue_task", { task: "c1" });
    expect(textOf(result)).toContain('Its card "Login", which an agent had deleted, is back and stands at the top of To do, its agent chip cleared.');
    expect(column("todo")).toEqual(["c1", "c2", "c3"]);
    expect(column("doing")).toEqual([]);
    expect(boardNow().cards.c1.agent).toBeUndefined();
    expect(missionNow().queue?.[0]).toMatchObject({ title: "Login", card: "c1" });
  });

  it("names a task by its whole title before the start of another's: Login is not Login tests, Docs is not Docs site", async () => {
    nodesStore.getState().update("chef", {
      mission: mission({ queue: [{ title: "Login tests", brief: "test it", budgetMin: 10 }, { title: "Docs site", brief: "site", budgetMin: 10 }, { title: "Docs", brief: "write docs", budgetMin: 10, card: "c2" }] }),
    });
    expect(textOf(await managerTool("boss", "drop_task", { task: "Login" }))).toContain('"Login" is dropped');
    expect(robin().abandoned).toBe(true);
    expect(missionNow().queue?.map((q) => q.title)).toEqual(["Login tests", "Docs site", "Docs"]);
    // Docs leaves the queue with its card in Done; re-queued by its title, it is that one that comes back, not Docs site.
    agentMoves("c2", "done");
    settleQueue("chef");
    expect(missionNow().queue?.map((q) => q.title)).toEqual(["Login tests", "Docs site"]);
    await managerTool("boss", "requeue_task", { task: "Docs" });
    expect(missionNow().queue?.map((q) => q.title)).toEqual(["Docs", "Login tests", "Docs site"]);
    // A start that fits two titles names none.
    expect((await managerTool("boss", "requeue_task", { task: "Do" })).isError).toBe(true);
  });

  it("keeps a waiting task that others wait for: dropped, they would start without its work", async () => {
    nodesStore.getState().update("chef", {
      mission: mission({ queue: [{ title: "Docs", brief: "write docs", budgetMin: 10, card: "c2" }, { title: "Tests", brief: "write tests", budgetMin: 10, card: "c3", waitsFor: ["Docs"] }] }),
    });
    const result = await managerTool("boss", "drop_task", { task: "Docs" });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('"Tests" waits for "Docs" in the queue: dropped, it would let it start without its work. Nothing was dropped: drop it first, or leave "Docs" in the queue.');
    expect(missionNow().queue?.map((q) => q.title)).toEqual(["Docs", "Tests"]);
    expect(notices()).toEqual([]);
  });

  it("moves no card on a report from the agent that left the task: it is the queue's again", async () => {
    nodesStore.getState().update("chef", { mission: mission({ members: [member("robin", "Robin", "Login", { linked: true })] }) });
    await managerTool("boss", "requeue_task", { task: "Login" });
    recordMemberReport("chef", robin(), { summary: "did it anyway", status: "termine", at: 5 });
    await Promise.resolve();
    expect(column("todo")).toEqual(["c1", "c2", "c3"]);
    expect(boardNow().columns.map((c) => c.title)).toEqual(["To do", "In progress", "Done"]);
    expect(robin()).toMatchObject({ abandoned: true, report: { status: "termine" } });
  });

  it("only interrupts a linked holder: its terminal is the user's", async () => {
    nodesStore.getState().update("chef", { mission: mission({ members: [member("robin", "Robin", "Login", { linked: true })] }) });
    const result = await managerTool("boss", "requeue_task", { task: "Login" });
    expect(textOf(result)).toContain("Robin, a linked agent (the user's own), was interrupted, not stopped");
    expect(vi.mocked(pauseAgents)).toHaveBeenCalled();
    expect(vi.mocked(stopTerminal)).not.toHaveBeenCalled();
    expect(robin().abandoned).toBe(true);
    expect(notices()[0].text).toEqual({ who: "Manager", what: "Login", did: "re-queued it, interrupted Robin" });
  });

  it("refuses an unknown task, naming the mission's, and any decision once the mission is not running", async () => {
    const unknown = await managerTool("boss", "requeue_task", { task: "Deploy" });
    expect(unknown.isError).toBe(true);
    expect(textOf(unknown)).toContain('Its tasks: "Docs", "Tests", "Login".');
    expect((await managerTool("boss", "drop_task", { task: "" })).isError).toBe(true);
    setMission("chef", { state: "terminee" });
    for (const [name, args] of [["requeue_task", { task: "Docs" }], ["drop_task", { task: "Docs" }], ["restore_board_card", { card: "c2" }]] as const) {
      const result = await managerTool("boss", name, args);
      expect(result.isError, name).toBe(true);
      expect(textOf(result), name).toBe("No mission under way.");
    }
    expect(notices()).toEqual([]);
  });

  it("drops a waiting task: it leaves the queue, its card stays, and requeue_task brings it back first", async () => {
    const result = await managerTool("boss", "drop_task", { task: "Tests" });
    expect(textOf(result)).toBe('"Tests" left the queue: no agent will take it. requeue_task brings it back. Its card "Tests" stays in To do: move it with move_card if the board should show the task dropped.');
    expect(missionNow().queue?.map((q) => q.title)).toEqual(["Docs"]);
    expect(column("todo")).toEqual(["c2", "c3"]);
    expect(vi.mocked(stopTerminal)).not.toHaveBeenCalled();
    expect(notices().map((n) => n.text)).toEqual([{ who: "Manager", what: "Tests", did: "dropped it" }]);
    await managerTool("boss", "requeue_task", { task: "Tests" });
    expect(missionNow().queue?.map((q) => [q.title, q.brief])).toEqual([["Tests", "write tests"], ["Docs", "write docs"]]);
    expect(column("todo")).toEqual(["c3", "c2"]);
  });

  it("drops a held task: its agent is stopped and abandoned, its card stays, and finish no longer counts it", async () => {
    const result = await managerTool("boss", "drop_task", { task: "Login" });
    expect(textOf(result)).toContain('"Login" is dropped: nobody takes it up, and finish no longer counts it as work left.');
    expect(textOf(result)).toContain('Its card "Login" stays in In progress');
    expect(robin().abandoned).toBe(true);
    expect(vi.mocked(stopTerminal).mock.calls.map(([id]) => id)).toEqual(["robin"]);
    expect(column("doing")).toEqual(["c1"]);
    expect(vi.mocked(pumpQueue)).toHaveBeenCalledWith("chef");
    expect(notices().map((n) => n.text)).toEqual([{ who: "Manager", what: "Login", did: "dropped it, stopped Robin" }]);
    // Nothing left to drop; and finish names only the waiting tasks.
    expect(textOf(await managerTool("boss", "drop_task", { task: "Login" }))).toBe('Nobody holds "Login" any more and it does not wait in the queue: nothing to drop.');
    const finish = await managerTool("boss", "terminer", { bilan: "done" });
    expect(finish.isError).toBe(true);
    expect(textOf(finish)).toContain("Docs");
    expect(textOf(finish)).not.toContain("Login");
  });

  it("refuses to drop a task done or merged", async () => {
    nodesStore.getState().update("chef", { mission: mission({ members: [member("robin", "Robin", "Login", { report: { summary: "ok", status: "termine", at: 2 } })] }) });
    const done = await managerTool("boss", "drop_task", { task: "Login" });
    expect(done.isError).toBe(true);
    expect(textOf(done)).toContain("Robin reported it done");
    nodesStore.getState().update("chef", { mission: mission({ members: [member("robin", "Robin", "Login", { report: { summary: "ok", status: "termine", at: 2 }, merged: true })] }) });
    const merged = await managerTool("boss", "drop_task", { task: "Login" });
    expect(textOf(merged)).toBe('"Login" is done and merged into the mission\'s branch: nothing to drop. requeue_task has it done again.');
    expect(robin().abandoned).toBeUndefined();
    expect(vi.mocked(stopTerminal)).not.toHaveBeenCalled();
  });

  it("puts back a card an agent deleted, with its id, where it stood: its task keeps it", async () => {
    agentDeletes("c2");
    expect(column("todo")).toEqual(["c3"]);
    const result = await managerTool("boss", "restore_board_card", { card: "c2" });
    expect(textOf(result)).toBe('"Docs" is back in To do, at position 1, with its id. It is the card of the task "Docs", which keeps it.');
    expect(column("todo")).toEqual(["c2", "c3"]);
    expect(boardNow().cards.c2).toEqual({ id: "c2", title: "Docs", notes: "", priority: "none" });
    expect(missionNow().queue?.[0]).toMatchObject({ title: "Docs", card: "c2" });
    expect(notices().map((n) => [n.text, n.nodeId])).toEqual([[{ who: "Manager", what: "Docs", did: "put it back" }, "b"]]);
    const again = await managerTool("boss", "restore_board_card", { card: "Docs" });
    expect(again.isError).toBe(true);
    expect(textOf(again)).toBe('"Docs" is on the board already, in To do: nothing to put back.');
  });

  it("puts a card deleted with its column at the end of To do, and says so", async () => {
    const removed = removeColumnUndoable("b", "doing")!;
    missionColumnChanged("b", { actorId: "batman", actor: "Batman", verb: "deleted", column: "In progress", cards: ["c1"], before: removed.before });
    const result = await managerTool("boss", "restore_board_card", { card: "Login" });
    expect(textOf(result)).toBe('"Login" is back with its id, at the end of To do: the column it stood in is gone too. It is the card of the task "Login", which keeps it.');
    expect(column("todo")).toEqual(["c2", "c3", "c1"]);
  });

  it("refuses a card no agent deleted (moved only, or the user's own delete), and one deleted before the go-ahead", async () => {
    agentMoves("c3", "doing");
    // The user deletes it with the board's menu: no agent's delete, nothing kept for it.
    const without = removeCard(boardNow(), "c3");
    nodesStore.getState().update("b", { columns: without.columns, cards: without.cards });
    const moved = await managerTool("boss", "restore_board_card", { card: "c3" });
    expect(moved.isError).toBe(true);
    expect(textOf(moved)).toContain("None is deleted and not back.");
    agentDeletes("c2");
    const listed = await managerTool("boss", "restore_board_card", { card: "nope" });
    expect(textOf(listed)).toContain('Deleted and not back: "Docs" (c2).');
    // A new go-ahead: what an earlier mission kept is not this one's.
    setMission("chef", { startedAt: Date.now() + 1000 });
    expect(textOf(await managerTool("boss", "restore_board_card", { card: "c2" }))).toContain("is no card an agent deleted");
    expect(column("todo")).toEqual([]);
  });
});

describe("requeue_task with lane: the Manager settles a task handed back and forth (docs/design/fleets.md, lanes)", () => {
  const handoffs = [{ from: "Robin", to: "docs", why: "w", at: 1 }];
  const lanes = () => nodesStore.getState().update("chef", { mission: mission({ plan: [{ title: "Login", brief: "log in", agent: "Robin", budgetMin: 10, card: "c1", lane: "api" }], queue: [{ title: "Docs", brief: "write docs", budgetMin: 10, card: "c2", lane: "docs", handoffs }, { title: "Tests", brief: "write tests", budgetMin: 10, card: "c3" }] }) });

  it("puts the task first in the lane it names, its hand-offs kept", async () => {
    lanes();
    const result = await managerTool("boss", "requeue_task", { task: "Docs", lane: "API" });
    expect(result.isError).not.toBe(true);
    expect(missionNow().queue?.[0]).toMatchObject({ title: "Docs", lane: "api", handoffs });
    expect(missionNow().queue).toHaveLength(2);
  });

  it("refuses a lane the mission does not have, naming its lanes, and changes nothing", async () => {
    lanes();
    const result = await managerTool("boss", "requeue_task", { task: "Docs", lane: "db" });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(messages(editMessages).decide.laneUnknown("db", ["api", "docs"]));
    expect(missionNow().queue?.map((q) => [q.title, q.lane])).toEqual([
      ["Docs", "docs"],
      ["Tests", undefined],
    ]);
  });
});
