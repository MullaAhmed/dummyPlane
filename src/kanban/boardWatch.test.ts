// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { wiredBoardsOf } from "@/agents/boardLinks";
import { isClosedNode } from "@/agents/closedNode";
import { hasSpawnedAtWork, markReported, unmarkReported } from "@/agents/spawnFamily";
import { notify } from "@/mission/events";
import type { KanbanCard, KanbanPayload, TerminalPayload } from "@/nodes/types";
import { agentActivityStore, type AgentActivity } from "@/store/agentActivity";
import { backgroundTasksStore } from "@/store/backgroundTasks";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore, type TerminalStatus } from "@/store/terminalStatus";
import { forgetLimits, holdLimit } from "@/usage/limit";
import { moveCard } from "./board";
import { checkBoards, HELD_REST_MS, STALE_REST_MS } from "./boardWatch";
import { boardAgents, cardState } from "./carrierState";
import { boardWritten, unwrittenWork } from "./unwritten";

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { NEVER: "never" }, newElementWith: (e: object, fields: object) => ({ ...e, ...fields }) }));
vi.mock("@/mission/events", () => ({ notify: vi.fn() }));
vi.mock("@/agents/boardLinks", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/agents/boardLinks")>()), wiredBoardsOf: vi.fn(() => []) }));
vi.mock("@/agents/closedNode", () => ({ isClosedNode: vi.fn(() => false) }));
vi.mock("@/agents/spawnFamily", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/agents/spawnFamily")>()), hasSpawnedAtWork: vi.fn(() => false) }));

const NOW = 1_800_000_000_000;
const MINUTE = 60_000;

const terminal = (id: string, name: string, extra: Partial<TerminalPayload> = {}) =>
  nodesStore.getState().create(id, { workspaceId: "w1", kind: "terminal", payload: { title: "", name, agent: "claude", cwd: "C:/code", shell: "default", command: "", ...extra } });
const card = (id: string, title: string, extra: Partial<KanbanCard> = {}): KanbanCard => ({ id, title, notes: "", priority: "none", ...extra });
const board = (): KanbanPayload => (nodesStore.getState().nodes.b1 as { payload: KanbanPayload }).payload;
const status = (id: string, value: TerminalStatus) => terminalStatusStore.getState().set(id, value);
const activity = (id: string, value: AgentActivity) => agentActivityStore.setState((s) => ({ activities: { ...s.activities, [id]: value } }));
const rests = (id: string, min: number) => activity(id, { activity: "idle", since: NOW - min * MINUTE } as AgentActivity);
const on = (id: string) => boardAgents("b1").carriers[id];

beforeEach(async () => {
  mockIPC(() => undefined);
  vi.clearAllMocks();
  vi.mocked(isClosedNode).mockReturnValue(false);
  vi.mocked(hasSpawnedAtWork).mockReturnValue(false);
  forgetLimits();
  backgroundTasksStore.setState({ sessions: {} });
  agentActivityStore.setState({ activities: {} });
  nodesStore.setState({ nodes: {} });
  await terminal("batman", "Batman");
  await terminal("robin", "Robin", { spawnedBy: "batman", forCards: [{ board: "b1", card: "c1" }] });
  await nodesStore.getState().create("b1", {
    workspaceId: "w1",
    kind: "kanban",
    payload: {
      columns: [
        { id: "todo", title: "To do", cardIds: [] },
        { id: "doing", title: "In progress", cardIds: ["c1", "c2", "c3"] },
        { id: "done", title: "Done", cardIds: [] },
      ],
      cards: { c1: card("c1", "Login", { agent: "Robin" }), c2: card("c2", "Logout", { held: { by: "batman", at: NOW - 40 * MINUTE } }), c3: card("c3", "Docs", { held: { by: "batman", at: NOW - 9 * MINUTE } }) },
    },
  });
  for (const id of ["batman", "robin"]) {
    status(id, { state: "running" });
    unmarkReported(id);
  }
});

describe("where the agent on a card stands", () => {
  it("is read from the agent: at work, waiting, at rest, its tasks behind it, at its limit, asleep, stopped, gone to its shell, closed", () => {
    activity("robin", { activity: "working", since: NOW } as AgentActivity);
    expect(on("c1")).toEqual({ id: "robin", name: "Robin", mark: "working" });
    activity("robin", { activity: "waiting", since: NOW } as AgentActivity);
    expect(on("c1").mark).toBe("waiting");
    // The Decider answers for the user: nobody is waited for.
    activity("robin", { activity: "waiting", since: NOW, deciding: true } as AgentActivity);
    expect(on("c1").mark).toBe("working");
    rests("robin", 1);
    expect(on("c1").mark).toBe("idle");
    backgroundTasksStore.getState().set("robin", 1);
    expect(on("c1").mark).toBe("tasks");
    holdLimit("robin", { name: "5-hour", resets: "8:50pm (Asia/Kolkata)", until: NOW + MINUTE, line: "", since: NOW });
    expect(on("c1")).toMatchObject({ mark: "limit", resets: "8:50pm" });
    activity("robin", { activity: "idle", since: NOW, left: true } as AgentActivity);
    expect(on("c1").mark).toBe("left");
    status("robin", { state: "exited", code: 1 });
    expect(on("c1").mark).toBe("stopped");
    nodesStore.getState().update("robin", { stoppedIdle: true });
    expect(on("c1").mark).toBe("asleep");
    vi.mocked(isClosedNode).mockImplementation((id) => id === "robin");
    expect(on("c1").mark).toBe("closed");
  });

  it("says nothing of a card in Done but that its agent works, nor of one its report settled, or that bears another name", () => {
    nodesStore.getState().update("b1", moveCard(board(), "c1", "done"));
    rests("robin", 1);
    expect(on("c1")).toBeUndefined();
    activity("robin", { activity: "working", since: NOW } as AgentActivity);
    expect(on("c1").mark).toBe("working");
    nodesStore.getState().update("robin", { forCards: [{ board: "b1", card: "c1", settled: true }] });
    expect(on("c1")).toBeUndefined();
    nodesStore.getState().update("robin", { forCards: [{ board: "b1", card: "c1" }] });
    nodesStore.getState().update("b1", { cards: { ...board().cards, c1: card("c1", "Login", { agent: "Cyborg" }) } });
    expect(on("c1")).toBeUndefined();
  });

  it("gives way to a blocked report that stands, and comes back once the agent works again", () => {
    nodesStore.getState().update("b1", { cards: { ...board().cards, c1: card("c1", "Login", { agent: "Robin", agentStatus: "blocked" }) } });
    rests("robin", 1);
    expect(on("c1")).toBeUndefined();
    activity("robin", { activity: "working", since: NOW } as AgentActivity);
    expect(on("c1").mark).toBe("working");
  });

  it("follows a running mission's agent on the card's task until it reports: merged or not, its card is no work of its then", async () => {
    const member = { nodeId: "robin", name: "Robin", task: "Login", sentAt: NOW };
    const mission = (extra: object) => ({ state: "en_cours" as const, maxAgents: 4, name: "Auth", board: "b1", plan: [{ title: "Login", brief: "", agent: "Robin", card: "c1" }], members: [{ ...member, ...extra }] });
    nodesStore.getState().update("robin", { forCards: undefined });
    await nodesStore.getState().create("fleet", { workspaceId: "w1", kind: "fleet", payload: { name: "Chef", mission: mission({}) as never } });
    rests("robin", 1);
    expect(on("c1")).toEqual({ id: "robin", name: "Robin", mark: "idle" });
    nodesStore.getState().update("fleet", { mission: mission({ report: { status: "termine", summary: "Built.", at: NOW } }) as never });
    expect(on("c1")).toBeUndefined();
  });

  it("gives a mission's blocked agent its alert back only once it rests: answered, it is at work again", async () => {
    const mission = { state: "en_cours" as const, maxAgents: 4, name: "Auth", board: "b1", plan: [{ title: "Login", brief: "", agent: "Robin", card: "c1" }], members: [{ nodeId: "robin", name: "Robin", task: "Login", sentAt: NOW, report: { status: "bloque", summary: "The key?", at: NOW } }] };
    nodesStore.getState().update("robin", { forCards: undefined });
    nodesStore.getState().update("b1", { cards: { ...board().cards, c1: card("c1", "Login", { agent: "Robin", agentStatus: "blocked" }) } });
    await nodesStore.getState().create("fleet", { workspaceId: "w1", kind: "fleet", payload: { name: "Chef", mission: mission as never } });
    rests("robin", 1);
    expect(on("c1")).toBeUndefined();
    activity("robin", { activity: "working", since: NOW } as AgentActivity);
    expect(on("c1").mark).toBe("working");
  });

  it("names who holds a card no agent carries, and since when nothing was heard of it, while it stands in progress", () => {
    expect(boardAgents("b1").holders).toEqual({ c2: { holder: "Batman", at: NOW - 40 * MINUTE }, c3: { holder: "Batman", at: NOW - 9 * MINUTE } });
    expect(cardState("batman", boardAgents("b1"), board().cards.c2, NOW)).toEqual({ held_by: "you, last touched 40 min ago" });
    expect(cardState("robin", boardAgents("b1"), board().cards.c2, NOW)).toEqual({ held_by: "Batman, last touched 40 min ago" });
    vi.mocked(isClosedNode).mockImplementation((id) => id === "batman");
    expect(boardAgents("b1").holders.c2.holder).toBe("");
  });
});

describe("the one reminder of the cards an agent put in progress", () => {
  it("names them all in one line once it has rested, and never again for the same stay", () => {
    rests("batman", HELD_REST_MS / MINUTE - 1);
    checkBoards(NOW);
    expect(notify).not.toHaveBeenCalled();
    rests("batman", HELD_REST_MS / MINUTE);
    checkBoards(NOW);
    expect(notify).toHaveBeenCalledTimes(1);
    // A reminder of dummyPlane's own: a chat gets it only at rest (`notify`'s atRest).
    expect(vi.mocked(notify).mock.calls[0]).toEqual(["batman", expect.stringContaining('You have been at rest for 8 min and "Logout" and "Docs" still stand in In progress'), undefined, { atRest: true }]);
    // It answered, rested again, and again: told once.
    rests("batman", 60);
    checkBoards(NOW);
    expect(notify).toHaveBeenCalledTimes(1);
    // Out of the column and put back: another stay.
    nodesStore.getState().update("b1", moveCard(moveCard(board(), "c2", "todo"), "c2", "doing"));
    nodesStore.getState().update("b1", { cards: { ...board().cards, c2: { ...board().cards.c2, held: { by: "batman", at: NOW } } } });
    checkBoards(NOW);
    expect(notify).toHaveBeenCalledTimes(2);
    expect(vi.mocked(notify).mock.calls[1][1]).toContain('"Logout" still stands');
  });

  it("comes while its sub-agents work: the card is its own, not theirs", () => {
    vi.mocked(hasSpawnedAtWork).mockReturnValue(true);
    rests("batman", 20);
    checkBoards(NOW);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["at its usage limit", () => holdLimit("batman", { name: "5-hour", resets: null, until: null, line: "", since: NOW })],
    ["with a command running behind it", () => backgroundTasksStore.getState().set("batman", 1)],
    ["at work", () => activity("batman", { activity: "working", since: NOW - 20 * MINUTE } as AgentActivity)],
    ["stopped", () => status("batman", { state: "stopped" })],
    ["that quit to its shell", () => activity("batman", { activity: "idle", since: NOW - 20 * MINUTE, left: true } as AgentActivity)],
    ["that reported: a line would be new work to it", () => {
      nodesStore.getState().update("batman", { spawnedBy: "aquaman" });
      markReported("batman");
    }],
    ["on a board a running mission's Manager runs", () => void nodesStore.getState().create("fleet", { workspaceId: "w1", kind: "fleet", payload: { name: "Chef", mission: { state: "en_cours", maxAgents: 4, members: [], name: "Auth", board: "b1" } } })],
  ])("is not typed to an agent %s", async (_, given) => {
    rests("batman", 20);
    given();
    await Promise.resolve();
    checkBoards(NOW);
    expect(notify).not.toHaveBeenCalled();
    unmarkReported("batman");
  });
});

describe("an agent closed with no report", () => {
  it("is said on its card, which stays where it stands, until the close is undone", () => {
    vi.mocked(isClosedNode).mockImplementation((id) => id === "robin");
    checkBoards(NOW);
    expect(board().cards.c1.agentStatus).toBe("gone");
    expect(board().columns[1].cardIds).toContain("c1");
    vi.mocked(isClosedNode).mockReturnValue(false);
    checkBoards(NOW);
    expect(board().cards.c1.agentStatus).toBeUndefined();
  });

  it("leaves the card of one that reported, or that another agent took since, as it is", () => {
    vi.mocked(isClosedNode).mockImplementation((id) => id === "robin");
    nodesStore.getState().update("robin", { lastReport: { status: "failed", summary: "No." } });
    checkBoards(NOW);
    expect(board().cards.c1.agentStatus).toBeUndefined();
    nodesStore.getState().update("robin", { lastReport: undefined });
    nodesStore.getState().update("b1", { cards: { ...board().cards, c1: card("c1", "Login", { agent: "Cyborg" }) } });
    checkBoards(NOW);
    expect(board().cards.c1.agentStatus).toBeUndefined();
  });
});

describe("the word to an agent that worked and changed nothing on its board", () => {
  const said = () => vi.mocked(notify).mock.calls.filter(([, line]) => line.includes("since you last changed your board"));
  /** Batman works from `from` for `min` minutes, looked at on the clock's pace, then rests; answers when it stopped. */
  const works = (from: number, min: number) => {
    activity("batman", { activity: "working", since: from } as AgentActivity);
    for (let at = from; at <= from + min * MINUTE; at += 15_000) checkBoards(at);
    const end = from + min * MINUTE;
    activity("batman", { activity: "idle", since: end } as AgentActivity);
    return end;
  };

  beforeEach(() => {
    unwrittenWork.clear();
    vi.mocked(wiredBoardsOf).mockReturnValue([{ nodeId: "b1", board: board() }]);
  });

  it("is said once, after enough work and a short rest", () => {
    const end = works(NOW, 4);
    checkBoards(end + STALE_REST_MS - 1);
    expect(said()).toHaveLength(0);
    checkBoards(end + STALE_REST_MS);
    expect(said()).toHaveLength(1);
    expect(said()[0][0]).toBe("batman");
    // Its answer is a few seconds of work: no second line.
    checkBoards(works(end + 3 * MINUTE, 0.5) + STALE_REST_MS);
    expect(said()).toHaveLength(1);
  });

  it("is not said after little work, after a change of a board, nor with none wired", () => {
    checkBoards(works(NOW, 1) + STALE_REST_MS);
    unwrittenWork.clear();
    const changed = works(NOW + 10 * MINUTE, 4);
    boardWritten("batman");
    checkBoards(changed + STALE_REST_MS);
    vi.mocked(wiredBoardsOf).mockReturnValue([]);
    checkBoards(works(NOW + 20 * MINUTE, 4) + STALE_REST_MS);
    expect(said()).toHaveLength(0);
  });
});
