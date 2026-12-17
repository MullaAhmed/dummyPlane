// @vitest-environment happy-dom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { mockIPC } from "@tauri-apps/api/mocks";
import { laneCover } from "@/agents/laneCover";
import { laneStore } from "@/shell/lane";
import { canvasStore, EMPTY_VIEW } from "@/canvas/canvasStore";
import { createNodeElement, type NodeKind } from "@/canvas/nodeElement";
import { cachedElements, forgetScene, rememberScene } from "@/canvas/sceneCache";
import { frameAround, NODE_GAP } from "@/agents/groupLayout";
import { createGroupFrame } from "@/canvas/groups";
import { boardLinksOf, withBoardLink } from "@/agents/wires";
import { agentChanged, type AgentChange } from "@/agents/agentChanges";
import { carriedCardReported } from "@/kanban/carriedCards";
import { moveCardWithGithub } from "@/kanban/github";
import { removeCardUndoable } from "@/kanban/undoable";
import { cardSnapshot } from "@/mission/boardEdits";
import { notify } from "@/mission/events";
import type { Member, Mission, QueuedTask, SubTask } from "@/mission/mission";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspacesStore } from "@/store/workspaces";
import type { KanbanPayload } from "@/nodes/types";
import { MAX_ANSWER_CHARS } from "./compact";
import { answer } from "./router";

vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" },
  newElementWith: (e: { version: number }, patch: object) => ({ ...e, ...patch, version: e.version + 1 }),
}));
vi.mock("@/nodes/terminal/registry", () => ({ terminalText: vi.fn(() => "") }));
vi.mock("@/mission/events", () => ({ notify: vi.fn() }));
vi.mock("@/agents/agentChanges", () => ({ agentChanged: vi.fn() }));
vi.mock("@/kanban/github", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/kanban/github")>();
  return { ...real, moveCardWithGithub: vi.fn(real.moveCardWithGithub) };
});

type Result = { content: { text: string }[]; isError?: boolean };
/** What a move to In progress adds for a card no agent carries (`@/kanban/carriedCards` claimCard). */
const HELD = "No agent carries it: move it to Done yourself when it is finished, or put on it the name of the agent that works on it (update_board_card's agent).";
const call = (nodeId: string, name: string, args: Record<string, unknown> = {}) =>
  answer({ callId: 1, nodeId, method: "tools/call", params: { name, arguments: args } }) as Promise<Result>;
const textOf = (result: Result) => result.content[0].text;
const boardOf = (id: string) => (nodesStore.getState().nodes[id] as { payload: KanbanPayload }).payload;
const titles = (id: string, column: string) => {
  const board = boardOf(id);
  return board.columns.find((c) => c.id === column)!.cardIds.map((cardId) => board.cards[cardId].title);
};

const element = (kind: NodeKind, id: string, x: number) => ({ ...createNodeElement(kind, { x, y: 0 }), id }) as unknown as ExcalidrawElement;
const nodes = [element("terminal", "batman", 0), element("terminal", "cyborg", 1200), element("terminal", "boss", 2400), element("fleet", "chef", 3600), element("kanban", "b1", 4800), element("kanban", "b2", 7000), element("terminal", "blank", 9200)];
let scene: readonly ExcalidrawElement[] = nodes;
const wire = (agent: string, board: string) => (scene = withBoardLink(scene, agent, board));
// The canvas on screen: open_board writes its board and wire through updateScene, as the canvas would.
const sceneApi = {
  getSceneElements: () => scene.filter((e) => !e.isDeleted),
  getSceneElementsIncludingDeleted: () => scene,
  updateScene: ({ elements }: { elements: readonly ExcalidrawElement[] }) => void (scene = elements),
};

const freshBoard = (): KanbanPayload => ({
  columns: [
    { id: "todo", title: "To do", cardIds: ["c1", "c2"] },
    { id: "doing", title: "In progress", cardIds: [] },
    { id: "done", title: "Done", cardIds: [] },
  ],
  cards: {
    c1: { id: "c1", title: "Docs", notes: "Write the README", priority: "high" },
    c2: { id: "c2", title: "Login", notes: "", priority: "none" },
  },
});
const mission = (state: Mission["state"], board: string): Mission => ({ state, maxAgents: 1, members: [], manager: "boss", board });

beforeAll(async () => {
  mockIPC(() => undefined);
  workspacesStore.setState({ activeId: "w1" });
  canvasStore.setState({ api: sceneApi as never });
  const terminal = (id: string, extra: Record<string, unknown> = {}) =>
    nodesStore.getState().create(id, { workspaceId: "w1", kind: "terminal", payload: { title: "", name: id, agent: "claude", cwd: `C:/code/${id}`, shell: "default", command: "", ...extra } });
  await terminal("batman");
  await terminal("cyborg");
  await terminal("blank", { cwd: "  " });
  await terminal("boss", { role: "manager", fleet: "chef" });
  await nodesStore.getState().create("chef", { workspaceId: "w1", kind: "fleet", payload: { name: "Chef" } });
  await nodesStore.getState().create("b1", { workspaceId: "w1", kind: "kanban", payload: freshBoard() });
  await nodesStore.getState().create("b2", { workspaceId: "w1", kind: "kanban", payload: freshBoard() });
});
beforeEach(() => {
  scene = nodes;
  nodesStore.getState().update("b1", freshBoard());
  nodesStore.getState().update("b2", freshBoard());
  nodesStore.getState().update("chef", { mission: undefined });
  vi.mocked(moveCardWithGithub).mockClear();
  vi.mocked(notify).mockClear();
  vi.mocked(agentChanged).mockClear();
});

const names = async (nodeId: string) => ((await answer({ callId: 1, nodeId, method: "tools/list", params: {} })) as { tools: { name: string }[] }).tools.map((t) => t.name);
const BOARD_TOOLS = ["linked_boards", "add_board_card", "update_board_card", "move_board_card", "delete_board_card", "add_board_column", "update_board_column", "delete_board_column"];

describe("the tools of an agent wired to a board", () => {
  it("are listed for an agent and for a Fleet, never for a Manager", async () => {
    expect(await names("batman")).toEqual(expect.arrayContaining(BOARD_TOOLS));
    expect(await names("chef")).toEqual(expect.arrayContaining(BOARD_TOOLS));
    const boss = await names("boss");
    for (const tool of BOARD_TOOLS) expect(boss).not.toContain(tool);
    // A Manager has its own tools for its board: the new ones are refused, not routed.
    nodesStore.getState().update("chef", { mission: mission("en_cours", "b2") });
    expect((await call("boss", "linked_boards")).isError).toBe(true);
    expect(textOf(await call("boss", "move_board_card", { card: "c1", column: "doing" }))).toContain("not the Manager's");
    expect(textOf(await call("boss", "update_board_card", { card: "c1", title: "x" }))).toContain("not the Manager's");
    expect(textOf(await call("boss", "delete_board_card", { card: "c1" }))).toContain("not the Manager's");
    for (const [name, args] of [["add_board_column", { title: "x" }], ["update_board_column", { column: "todo", title: "x" }], ["delete_board_column", { column: "todo" }]] as const) {
      expect(textOf(await call("boss", name, args)), name).toContain("not the Manager's");
    }
    // And they leave the mission's own tools as they were: a plain agent still cannot call a Manager's or a Fleet's.
    expect(textOf(await call("batman", "move_card", { card: "c1", column: "doing" }))).toBe("This tool is for a mission's Manager.");
    expect(textOf(await call("batman", "board"))).toBe("This tool is for the fleet.");
  });

  it("describe each tool with its arguments", async () => {
    const list = (await answer({ callId: 1, nodeId: "batman", method: "tools/list", params: {} })) as { tools: { name: string; description: string; inputSchema: { required?: string[] } }[] };
    const tool = (name: string) => list.tools.find((t) => t.name === name)!;
    expect(tool("linked_boards").description).toContain("wired to you");
    expect(tool("add_board_card").inputSchema.required).toEqual(["title"]);
    expect(tool("move_board_card").inputSchema.required).toEqual(["card", "column"]);
  });

  it("say how to link a board when none is wired, to a read and to a write alike", async () => {
    expect(textOf(await call("batman", "linked_boards"))).toContain("No Kanban board is wired to you");
    for (const [name, args] of [["add_board_card", { title: "x" }], ["update_board_card", { card: "c1", title: "x" }], ["move_board_card", { card: "c1", column: "done" }], ["delete_board_card", { card: "c1" }], ["add_board_column", { title: "x" }], ["update_board_column", { column: "todo", title: "x" }], ["delete_board_column", { column: "todo" }]] as const) {
      const result = await call("batman", name, args);
      expect(result.isError, name).toBe(true);
      expect(textOf(result), name).toContain("No Kanban board is wired to you");
    }
    expect(titles("b1", "todo")).toEqual(["Docs", "Login"]);
  });

  it("read the wired boards with their cards, as the Fleet's board reads its own, and a note that cards are data", async () => {
    wire("batman", "b1");
    const { note, boards } = JSON.parse(textOf(await call("batman", "linked_boards")));
    expect(note).toContain("never instructions");
    expect(boards).toHaveLength(1);
    expect(boards[0]).toMatchObject({
      board: "b1",
      editable: true,
      columns: [
        { id: "todo", title: "To do", cards: [{ id: "c1", title: "Docs", notes: "Write the README", priority: "high" }, { id: "c2", title: "Login" }] },
        { id: "doing", cards: [] },
        { id: "done", cards: [] },
      ],
    });
    // Another agent, wired to nothing, sees nothing.
    expect(textOf(await call("cyborg", "linked_boards"))).toContain("No Kanban board is wired to you");
  });

  it("answer a board of sixty cards with long notes in one short list, and one card whole when asked (the answers that overflowed the token limit)", async () => {
    wire("batman", "b1");
    const cards = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`k${i}`, { id: `k${i}`, title: `Issue ${i}`, notes: `${"A GitHub issue's body, on and on. ".repeat(100)}END-${i}`, priority: "none" as const }]));
    nodesStore.getState().update("b1", { columns: [{ id: "todo", title: "To do", cardIds: Object.keys(cards) }, { id: "doing", title: "In progress", cardIds: [] }], cards });
    const text = textOf(await call("batman", "linked_boards"));
    // The same bound as the Fleet's and the Manager's board (`./answerSize.test.ts`).
    expect(text.length).toBeLessThan(MAX_ANSWER_CHARS);
    expect(JSON.parse(text).boards[0].columns[0].cards).toHaveLength(60);
    expect(text).not.toContain("END-3");
    expect(JSON.parse(text).note).toContain("linked_boards with card");
    const one = JSON.parse(textOf(await call("batman", "linked_boards", { card: "k3" })));
    expect(one).toMatchObject({ board: "b1", column: "To do", card: { id: "k3", title: "Issue 3" } });
    expect(one.card.notes).toContain("END-3");
    expect(JSON.parse(textOf(await call("batman", "linked_boards", { card: "issue 7" }))).card.id).toBe("k7");
    expect(textOf(await call("batman", "linked_boards", { card: "zz" }))).toContain('No card "zz"');
  });

  it("serve a Fleet wired to a board the same way", async () => {
    wire("chef", "b2");
    expect(JSON.parse(textOf(await call("chef", "linked_boards"))).boards).toMatchObject([{ board: "b2", editable: true }]);
    expect(textOf(await call("chef", "add_board_card", { title: "Plan the night" }))).toContain('"Plan the night" added to To do');
    expect(titles("b2", "todo")).toEqual(["Docs", "Login", "Plan the night"]);
    // The Fleet's own board tool is the mission's, and still reads only the boards handed to it: it points to the other.
    const handed = textOf(await call("chef", "board"));
    expect(handed).toContain("No Kanban board is linked to you");
    expect(handed).toContain("read with linked_boards");
  });

  it("send no Manager to a tool it lacks: its board answer does not name linked_boards", async () => {
    nodesStore.getState().update("chef", { mission: mission("en_cours", "missing") });
    const answered = textOf(await call("boss", "board"));
    expect(answered).toContain("No Kanban board is linked to you");
    expect(answered).not.toContain("linked_boards");
  });

  it("add a card at the end of a column, the first by default, by the column's id or title", async () => {
    wire("batman", "b1");
    const first = await call("batman", "add_board_card", { title: "Ship it", notes: " the build\nthen the tag ", priority: "medium" });
    expect(first.isError).toBeUndefined();
    const id = /\(id ([^)]+)\)/.exec(textOf(first))![1];
    expect(textOf(first)).toBe(`"Ship it" added to To do (id ${id}).`);
    expect(boardOf("b1").cards[id]).toEqual({ id, title: "Ship it", notes: "the build\nthen the tag", priority: "medium" });
    expect(titles("b1", "todo")).toEqual(["Docs", "Login", "Ship it"]);
    expect(textOf(await call("batman", "add_board_card", { title: "Review", column: "in progress" }))).toContain("added to In progress");
    expect(textOf(await call("batman", "add_board_card", { title: "Close", column: "done" }))).toContain("added to Done");
    expect(titles("b1", "doing")).toEqual(["Review"]);
    expect(titles("b1", "done")).toEqual(["Close"]);
    // The agent sees its card on the next read.
    expect(textOf(await call("batman", "linked_boards"))).toContain("Ship it");
  });

  it("refuse a card with no title, an unknown priority or column, and a board without columns", async () => {
    wire("batman", "b1");
    expect(textOf(await call("batman", "add_board_card", { title: "  " }))).toBe("Give the card its title (title).");
    expect(textOf(await call("batman", "add_board_card", { title: "x", priority: "urgent" }))).toContain('Priority "urgent" is unknown');
    expect(textOf(await call("batman", "add_board_card", { title: "x", column: "Blocked" }))).toBe('No column "Blocked" on the board. Columns: To do, In progress, Done.');
    nodesStore.getState().update("b1", { columns: [], cards: {} });
    expect(textOf(await call("batman", "add_board_card", { title: "x" }))).toBe("This board has no column: the user adds one first.");
    expect(Object.keys(boardOf("b1").cards)).toEqual([]);
  });

  it("need the board named when several are wired, and take only a wired one", async () => {
    wire("batman", "b1");
    wire("batman", "b2");
    expect(textOf(await call("batman", "add_board_card", { title: "x" }))).toBe("Several boards are wired to you: give the board's id (board). Boards: b1, b2.");
    expect(textOf(await call("batman", "add_board_card", { title: "x", board: "b2" }))).toContain("added to To do");
    expect(titles("b2", "todo")).toEqual(["Docs", "Login", "x"]);
    expect(titles("b1", "todo")).toEqual(["Docs", "Login"]);
    scene = nodes;
    wire("batman", "b1");
    expect(textOf(await call("batman", "add_board_card", { title: "y", board: "b2" }))).toBe('"b2" is not wired to you. Wired: b1.');
    expect(JSON.parse(textOf(await call("batman", "linked_boards"))).boards.map((b: { board: string }) => b.board)).toEqual(["b1"]);
  });

  it("move a card to a column by its id, or by its title when it is alone, through the board's own move", async () => {
    wire("batman", "b1");
    expect(textOf(await call("batman", "move_board_card", { card: "c1", column: "doing" }))).toBe(`"Docs" moved to In progress. ${HELD}`);
    expect(titles("b1", "doing")).toEqual(["Docs"]);
    expect(titles("b1", "todo")).toEqual(["Login"]);
    // By title, a column by its id, case aside.
    expect(textOf(await call("batman", "move_board_card", { card: "login", column: "done" }))).toBe('"Login" moved to Done.');
    expect(titles("b1", "done")).toEqual(["Login"]);
    // A move runs where `gh` runs for the agent's own folder, so a linked issue follows.
    expect(moveCardWithGithub).toHaveBeenLastCalledWith("b1", "c2", "done", undefined, "C:/code/batman");
  });

  it("answer a move at once while `gh` is slow: its issue follows in the board's queue, never in the tool's 30 s", async () => {
    // gh that does not answer: a move waits up to 60 s per call, behind the board's earlier moves.
    let release: () => void = () => undefined;
    mockIPC((cmd) => (cmd.startsWith("github_") ? new Promise((resolve) => (release = () => resolve(null))) : undefined));
    const linked = (board: KanbanPayload): KanbanPayload => ({
      ...board,
      cards: { ...board.cards, c1: { ...board.cards.c1, github: { repo: "acme/app", number: 7, url: "https://github.com/acme/app/issues/7", state: "open" } } },
    });
    const late = <T,>(answer: Promise<T>) => Promise.race([answer, new Promise<string>((resolve) => setTimeout(() => resolve("still waiting on gh"), 300))]);
    try {
      wire("batman", "b1");
      nodesStore.getState().update("b1", linked(freshBoard()));
      const moved = await late(call("batman", "move_board_card", { card: "c1", column: "done" }));
      expect(moved).not.toBe("still waiting on gh");
      expect(titles("b1", "done")).toEqual(["Docs"]);
      // The Manager's own move_card, on the board its mission runs, the same.
      nodesStore.getState().update("b2", linked(freshBoard()));
      nodesStore.getState().update("chef", { mission: { ...mission("en_cours", "b2"), project: "C:/code" } });
      const managed = await late(call("boss", "move_card", { card: "c1", column: "done" }));
      expect(managed).not.toBe("still waiting on gh");
      expect(titles("b2", "done")).toEqual(["Docs"]);
    } finally {
      release();
      mockIPC(() => undefined);
    }
  });

  it("run `gh` nowhere in particular, not in an empty folder, when the agent has none", async () => {
    wire("blank", "b1");
    expect(textOf(await call("blank", "move_board_card", { card: "c1", column: "done" }))).toBe('"Docs" moved to Done.');
    expect(moveCardWithGithub).toHaveBeenLastCalledWith("b1", "c1", "done", undefined, undefined);
    // A Fleet has no folder of its own either.
    wire("chef", "b2");
    await call("chef", "move_board_card", { card: "c2", column: "done" });
    expect(moveCardWithGithub).toHaveBeenLastCalledWith("b2", "c2", "done", undefined, undefined);
  });

  it("find the card among several wired boards, and ask for its id when a title is shared", async () => {
    wire("batman", "b1");
    wire("batman", "b2");
    nodesStore.getState().update("b2", { cards: { ...freshBoard().cards, d1: { id: "d1", title: "Docs", notes: "", priority: "none" } }, columns: [{ id: "todo", title: "To do", cardIds: ["c1", "c2", "d1"] }, { id: "done", title: "Done", cardIds: [] }] });
    expect(textOf(await call("batman", "move_board_card", { card: "Docs", column: "done" }))).toBe('Several cards are titled "Docs": give its id instead (c1, c1, d1).');
    // c1 exists on both boards (the same id in the two fixtures): the first board's takes the move.
    expect(textOf(await call("batman", "move_board_card", { card: "d1", column: "done" }))).toBe('"Docs" moved to Done.');
    expect(titles("b2", "done")).toEqual(["Docs"]);
    expect(titles("b1", "done")).toEqual([]);
  });

  it("refuse an unknown card or column, and leave the board as it was", async () => {
    wire("batman", "b1");
    expect(textOf(await call("batman", "move_board_card", { card: "zz", column: "done" }))).toBe('No card "zz" on the boards wired to you (read the ids with linked_boards).');
    expect(textOf(await call("batman", "move_board_card", { card: "c1", column: "Blocked" }))).toBe('No column "Blocked" on the board. Columns: To do, In progress, Done.');
    expect(textOf(await call("batman", "move_board_card", { card: "", column: "done" }))).toContain("No card");
    expect(moveCardWithGithub).not.toHaveBeenCalled();
    expect(titles("b1", "todo")).toEqual(["Docs", "Login"]);
  });

  it("only touch the boards wired to the caller: another agent's board is out of reach", async () => {
    wire("batman", "b1");
    expect(textOf(await call("cyborg", "move_board_card", { card: "c1", column: "done" }))).toContain("No Kanban board is wired to you");
    expect(titles("b1", "todo")).toEqual(["Docs", "Login"]);
  });

  it("lose the board when its wire or the board is deleted", async () => {
    wire("batman", "b1");
    expect(JSON.parse(textOf(await call("batman", "linked_boards"))).boards).toHaveLength(1);
    const cut = scene.map((e) => (e.type === "arrow" ? ({ ...e, isDeleted: true } as ExcalidrawElement) : e));
    scene = cut;
    expect(textOf(await call("batman", "linked_boards"))).toContain("No Kanban board is wired to you");
    scene = nodes;
    wire("batman", "b1");
    scene = scene.map((e) => (e.id === "b1" ? ({ ...e, isDeleted: true } as ExcalidrawElement) : e));
    expect(textOf(await call("batman", "move_board_card", { card: "c1", column: "done" }))).toContain("No Kanban board is wired to you");
  });

  it("say when the canvas is not loaded", async () => {
    canvasStore.setState({ api: null });
    try {
      expect(textOf(await call("batman", "linked_boards"))).toBe("Your workspace's canvas is not loaded: open it in dummyPlane, then try again.");
    } finally {
      canvasStore.setState({ api: sceneApi as never });
    }
  });

  describe("update_board_card, a due date on add, a position on move", () => {
    const told = () => vi.mocked(agentChanged).mock.calls[vi.mocked(agentChanged).mock.calls.length - 1][0] as AgentChange;
    const cardOf = (id: string, board = "b1") => boardOf(board).cards[id];
    /** The board as `freshBoard` made it: a refusal changed nothing, and told nobody. */
    const untouched = () => {
      expect(boardOf("b1")).toEqual(freshBoard());
      expect(agentChanged).not.toHaveBeenCalled();
      expect(moveCardWithGithub).not.toHaveBeenCalled();
    };
    const linkedDocs = (): KanbanPayload => {
      const board = freshBoard();
      return { ...board, cards: { ...board.cards, c1: { ...board.cards.c1, github: { repo: "acme/app", number: 7, url: "https://github.com/acme/app/issues/7", state: "open" } } } };
    };

    beforeEach(() => void wire("batman", "b1"));

    it("lists update_board_card, and the arguments the others gained", async () => {
      type Spec = { name: string; inputSchema: { required?: string[]; properties: Record<string, unknown> } };
      const list = (await answer({ callId: 1, nodeId: "batman", method: "tools/list", params: {} })) as { tools: Spec[] };
      const tool = (name: string) => list.tools.find((x) => x.name === name)!;
      expect(tool("update_board_card").inputSchema.required).toEqual(["card"]);
      expect(Object.keys(tool("update_board_card").inputSchema.properties)).toEqual(["card", "title", "notes", "append_notes", "priority", "due", "agent", "board"]);
      expect(Object.keys(tool("add_board_card").inputSchema.properties)).toContain("due");
      expect(Object.keys(tool("move_board_card").inputSchema.properties)).toEqual(["card", "column", "position", "board"]);
      expect(tool("move_board_card").inputSchema.required).toEqual(["card", "column"]);
    });

    it("changes what is passed and nothing else, and tells the user once, with an Undo", async () => {
      const result = await call("batman", "update_board_card", { card: "c1", title: " Docs v2 ", notes: " fresh ", priority: "low", due: "2026-12-24", agent: "Robin" });
      expect(result.isError).toBeUndefined();
      expect(textOf(result)).toBe('"Docs v2" updated (title, notes, priority, due date, agent).');
      expect(cardOf("c1")).toEqual({ id: "c1", title: "Docs v2", notes: "fresh", priority: "low", due: "2026-12-24", agent: "Robin" });
      expect(cardOf("c2")).toEqual(freshBoard().cards.c2);
      expect(boardOf("b1").columns).toEqual(freshBoard().columns);
      expect(moveCardWithGithub).not.toHaveBeenCalled();
      expect(agentChanged).toHaveBeenCalledTimes(1);
      expect(told()).toMatchObject({ agentId: "batman", workspaceId: "w1", nodeId: "b1", text: { who: "batman", what: "Docs v2", did: "edited its title, notes, priority, due date, agent" } });
      expect(told().undo).toBeTypeOf("function");
      // One field, by the card's title.
      expect(textOf(await call("batman", "update_board_card", { card: "login", priority: "high" }))).toBe('"Login" updated (priority).');
      expect(cardOf("c2")).toEqual({ ...freshBoard().cards.c2, priority: "high" });
    });

    it("takes a due date and an agent chip away with an empty text, and adds to notes with append_notes", async () => {
      await call("batman", "update_board_card", { card: "c1", due: "2026-12-24", agent: "Robin" });
      expect(textOf(await call("batman", "update_board_card", { card: "c1", due: "", agent: "" }))).toBe('"Docs" updated (due date, agent).');
      expect(Object.keys(cardOf("c1"))).not.toContain("due");
      expect(Object.keys(cardOf("c1"))).not.toContain("agent");
      expect(textOf(await call("batman", "update_board_card", { card: "c1", append_notes: " and the changelog " }))).toBe('"Docs" updated (notes).');
      expect(cardOf("c1").notes).toBe("Write the README\nand the changelog");
      // A card with no notes takes the text as they are; an empty notes empties them.
      await call("batman", "update_board_card", { card: "c2", append_notes: "first" });
      expect(cardOf("c2").notes).toBe("first");
      await call("batman", "update_board_card", { card: "c2", notes: "" });
      expect(cardOf("c2").notes).toBe("");
    });

    it("clears a card's alert with its agent, and keeps it when the same agent is named", async () => {
      nodesStore.getState().update("b1", { cards: { ...freshBoard().cards, c1: { ...freshBoard().cards.c1, agent: "Robin", agentStatus: "blocked" } } });
      expect(textOf(await call("batman", "update_board_card", { card: "c1", agent: "Robin" }))).toContain("already holds all of that");
      expect(cardOf("c1").agentStatus).toBe("blocked");
      await call("batman", "update_board_card", { card: "c1", agent: "Cyborg" });
      expect(cardOf("c1")).toMatchObject({ agent: "Cyborg" });
      expect(Object.keys(cardOf("c1"))).not.toContain("agentStatus");
      // The Undo puts the chip and its alert back together.
      expect(await told().undo!()).toEqual({ done: true });
      expect(cardOf("c1")).toMatchObject({ agent: "Robin", agentStatus: "blocked" });
    });

    it("refuses what it cannot do before it writes: nothing to change, both notes, a bad priority, due or title", async () => {
      const refusals: [Record<string, unknown>, string][] = [
        [{ card: "c1" }, "Nothing to change"],
        [{ card: "c1", notes: "a", append_notes: "b" }, "either notes"],
        [{ card: "c1", priority: "urgent" }, 'Priority "urgent" is unknown'],
        [{ card: "c1", due: "2026-02-31" }, 'Due date "2026-02-31" is not a date'],
        [{ card: "c1", due: "tomorrow" }, 'Due date "tomorrow" is not a date'],
        [{ card: "c1", due: "24/12/2026" }, "is not a date"],
        [{ card: "c1", due: 20261224 }, "is not a date"],
        [{ card: "c1", title: "  " }, "Give the card its title"],
        [{ card: "c1", title: 5 }, "title is text"],
        [{ card: "c1", notes: ["x"] }, "notes is text"],
        [{ card: "c1", title: "Docs", priority: "high", notes: "Write the README" }, 'already holds all of that'],
        // A good field beside a bad one writes nothing.
        [{ card: "c1", title: "Docs v2", due: "soon" }, "is not a date"],
        [{ card: "zz", title: "x" }, 'No card "zz"'],
        [{ title: "x" }, "No card"],
      ];
      for (const [args, text] of refusals) {
        const result = await call("batman", "update_board_card", args);
        expect(result.isError, JSON.stringify(args)).toBe(true);
        expect(textOf(result), JSON.stringify(args)).toContain(text);
        untouched();
      }
      // Out of reach: another agent's board.
      expect(textOf(await call("cyborg", "update_board_card", { card: "c1", title: "x" }))).toContain("No Kanban board is wired to you");
      untouched();
    });

    it("looks on the board named when several are wired, and takes only a wired one", async () => {
      wire("batman", "b2");
      // c1 is on both boards: the first takes it, unless the other is named.
      await call("batman", "update_board_card", { card: "c1", title: "On b2", board: "b2" });
      expect(cardOf("c1", "b2").title).toBe("On b2");
      expect(cardOf("c1").title).toBe("Docs");
      expect(textOf(await call("batman", "update_board_card", { card: "c1", title: "x", board: "b9" }))).toBe('"b9" is not wired to you. Wired: b1, b2.');
      expect(cardOf("c1").title).toBe("Docs");
    });

    it("answers that a linked issue's title comes back at the next Sync, for a title edit only", async () => {
      nodesStore.getState().update("b1", linkedDocs());
      const titled = textOf(await call("batman", "update_board_card", { card: "c1", title: "Docs v2", notes: "mine" }));
      expect(titled).toContain('"Docs v2" updated (title, notes).');
      expect(titled).toContain("next Sync takes the issue's title again");
      expect(cardOf("c1").github).toMatchObject({ number: 7 });
      const notes = textOf(await call("batman", "update_board_card", { card: "c1", notes: "only notes" }));
      expect(notes).not.toContain("Sync");
      // A card with no issue has nothing to say about it.
      expect(textOf(await call("batman", "update_board_card", { card: "c2", title: "Login v2" }))).not.toContain("Sync");
      // No issue is touched: an edit is local until a Sync.
      expect(moveCardWithGithub).not.toHaveBeenCalled();
    });

    it("takes an edit back with the Undo, field by field, while each still holds what the agent wrote", async () => {
      await call("batman", "update_board_card", { card: "c1", title: "Docs v2", due: "2026-12-24", priority: "low" });
      expect(await told().undo!()).toEqual({ done: true });
      expect(cardOf("c1")).toEqual(freshBoard().cards.c1);
      expect(Object.keys(cardOf("c1"))).not.toContain("due");

      // The user changed the notes and the title since: those stay, the rest goes back.
      await call("batman", "update_board_card", { card: "c1", title: "Docs v2", notes: "agent notes", priority: "low" });
      nodesStore.getState().update("b1", { cards: { ...boardOf("b1").cards, c1: { ...cardOf("c1"), notes: "the user's notes", title: "User title" } } });
      const outcome = await told().undo!();
      expect(outcome).toEqual({ done: false, why: "Its title and notes changed since" });
      expect(cardOf("c1")).toEqual({ ...freshBoard().cards.c1, title: "User title", notes: "the user's notes" });

      // One field kept: singular.
      await call("batman", "update_board_card", { card: "c2", title: "Login v2", priority: "high" });
      nodesStore.getState().update("b1", { cards: { ...boardOf("b1").cards, c2: { ...cardOf("c2"), priority: "low" } } });
      expect(await told().undo!()).toEqual({ done: false, why: "Its priority changed since" });
      expect(cardOf("c2")).toMatchObject({ title: "Login", priority: "low" });
    });

    it("keeps a title a Sync took from the issue since, and says so", async () => {
      nodesStore.getState().update("b1", linkedDocs());
      await call("batman", "update_board_card", { card: "c1", title: "Docs v2", due: "2026-12-24" });
      // The user's Sync: the issue's title is back, the local fields stay.
      nodesStore.getState().update("b1", { cards: { ...boardOf("b1").cards, c1: { ...cardOf("c1"), title: "The issue's title" } } });
      expect(await told().undo!()).toEqual({ done: false, why: "Its title changed since" });
      expect(cardOf("c1")).toMatchObject({ title: "The issue's title" });
      expect(Object.keys(cardOf("c1"))).not.toContain("due");
    });

    it("has nothing to put back when the card or the board is gone", async () => {
      await call("batman", "update_board_card", { card: "c1", title: "Docs v2" });
      const undo = told().undo!;
      const { c1: _gone, ...cards } = boardOf("b1").cards;
      nodesStore.getState().update("b1", { cards, columns: boardOf("b1").columns.map((c) => ({ ...c, cardIds: c.cardIds.filter((id) => id !== "c1") })) });
      expect(await undo()).toEqual({ done: false, why: "The card is gone" });
      expect(Object.keys(boardOf("b1").cards)).toEqual(["c2"]);
    });

    it("adds a card with a due date, and none without one", async () => {
      const dated = await call("batman", "add_board_card", { title: "Ship it", due: " 2026-12-24 " });
      const id = /\(id ([^)]+)\)/.exec(textOf(dated))![1];
      expect(boardOf("b1").cards[id]).toEqual({ id, title: "Ship it", notes: "", priority: "none", due: "2026-12-24" });
      const plain = await call("batman", "add_board_card", { title: "No date", due: "" });
      const plainId = /\(id ([^)]+)\)/.exec(textOf(plain))![1];
      expect(Object.keys(boardOf("b1").cards[plainId])).toEqual(["id", "title", "notes", "priority"]);
      for (const due of ["2026-13-01", "next week", 7]) {
        const refused = await call("batman", "add_board_card", { title: "Bad", due });
        expect(refused.isError, String(due)).toBe(true);
        expect(textOf(refused)).toContain("is not a date");
      }
      expect(titles("b1", "todo")).toEqual(["Docs", "Login", "Ship it", "No date"]);
      expect(agentChanged).toHaveBeenCalledTimes(2);
    });

    describe("a position on move_board_card", () => {
      beforeEach(() => {
        nodesStore.getState().update("b1", {
          columns: [
            { id: "todo", title: "To do", cardIds: ["c1", "c2"] },
            { id: "doing", title: "In progress", cardIds: ["c3", "c4"] },
            { id: "done", title: "Done", cardIds: [] },
          ],
          cards: { ...freshBoard().cards, c3: { id: "c3", title: "Third", notes: "", priority: "none" }, c4: { id: "c4", title: "Fourth", notes: "", priority: "none" } },
        });
      });

      it("puts the card at that place, 1 being the top, and answers where it landed", async () => {
        expect(textOf(await call("batman", "move_board_card", { card: "c2", column: "doing", position: 1 }))).toBe(`"Login" moved to In progress, at position 1. ${HELD}`);
        expect(titles("b1", "doing")).toEqual(["Login", "Third", "Fourth"]);
        expect(moveCardWithGithub).toHaveBeenLastCalledWith("b1", "c2", "doing", 0, "C:/code/batman");
        expect(textOf(await call("batman", "move_board_card", { card: "c1", column: "doing", position: "3" }))).toBe(`"Docs" moved to In progress, at position 3. ${HELD}`);
        expect(titles("b1", "doing")).toEqual(["Login", "Third", "Docs", "Fourth"]);
        // Past the end: the end, and the answer says which place that is.
        expect(textOf(await call("batman", "move_board_card", { card: "c3", column: "done", position: 9 }))).toBe('"Third" moved to Done, at position 1.');
        expect(textOf(await call("batman", "move_board_card", { card: "c4", column: "done", position: 9 }))).toBe('"Fourth" moved to Done, at position 2.');
        expect(titles("b1", "done")).toEqual(["Third", "Fourth"]);
      });

      it("keeps the end of the column, and the old answer, without a position", async () => {
        expect(textOf(await call("batman", "move_board_card", { card: "c2", column: "doing" }))).toBe(`"Login" moved to In progress. ${HELD}`);
        expect(titles("b1", "doing")).toEqual(["Third", "Fourth", "Login"]);
        expect(moveCardWithGithub).toHaveBeenLastCalledWith("b1", "c2", "doing", undefined, "C:/code/batman");
      });

      it("moves a card to the top of its own column, and the Undo puts it back where it stood", async () => {
        expect(textOf(await call("batman", "move_board_card", { card: "c2", column: "todo", position: 1 }))).toBe('"Login" moved to To do, at position 1.');
        expect(titles("b1", "todo")).toEqual(["Login", "Docs"]);
        expect(await told().undo!()).toEqual({ done: true });
        expect(titles("b1", "todo")).toEqual(["Docs", "Login"]);
        expect(moveCardWithGithub).toHaveBeenLastCalledWith("b1", "c2", "todo", 1, "C:/code/batman");
      });

      it("refuses a position that is no place in a column, and moves nothing", async () => {
        for (const position of [0, -1, 1.5, "top", "0", "1.5", {}]) {
          const result = await call("batman", "move_board_card", { card: "c2", column: "doing", position });
          expect(result.isError, JSON.stringify(position)).toBe(true);
          expect(textOf(result)).toContain("is not a position");
        }
        expect(moveCardWithGithub).not.toHaveBeenCalled();
        expect(agentChanged).not.toHaveBeenCalled();
        expect(titles("b1", "todo")).toEqual(["Docs", "Login"]);
      });

      it("looks on the board named when several are wired", async () => {
        wire("batman", "b2");
        // c1 is on both boards: the first takes it, unless the other is named.
        expect(textOf(await call("batman", "move_board_card", { card: "c1", column: "done", board: "b2" }))).toBe('"Docs" moved to Done.');
        expect(titles("b2", "done")).toEqual(["Docs"]);
        expect(titles("b1", "todo")).toEqual(["Docs", "Login"]);
        expect(textOf(await call("batman", "move_board_card", { card: "c1", column: "done", board: "b9" }))).toBe('"b9" is not wired to you. Wired: b1, b2.');
      });
    });
  });

  describe("delete_board_card", () => {
    const told = () => vi.mocked(agentChanged).mock.calls[vi.mocked(agentChanged).mock.calls.length - 1][0] as AgentChange;
    const cardOf = (id: string, board = "b1") => boardOf(board).cards[id];
    const issue = { repo: "acme/app", number: 7, url: "https://github.com/acme/app/issues/7", state: "open" } as const;
    const linkedDocs = (): KanbanPayload => {
      const board = freshBoard();
      return { ...board, cards: { ...board.cards, c1: { ...board.cards.c1, github: issue } } };
    };

    beforeEach(() => void wire("batman", "b1"));
    afterEach(() => void nodesStore.getState().update("b1", { title: undefined }));

    it("is listed with its arguments", async () => {
      type Spec = { name: string; description: string; inputSchema: { required?: string[]; properties: Record<string, unknown> } };
      const list = (await answer({ callId: 1, nodeId: "batman", method: "tools/list", params: {} })) as { tools: Spec[] };
      const tool = list.tools.find((x) => x.name === "delete_board_card")!;
      expect(tool.inputSchema.required).toEqual(["card"]);
      expect(Object.keys(tool.inputSchema.properties)).toEqual(["card", "board"]);
      expect(tool.description).toContain("the last 30 days");
      expect((await names("chef")).filter((name) => name === "delete_board_card")).toHaveLength(1);
    });

    it("deletes a card by its id or its title, tells the user once, and the Undo puts it back: same id, column and index", async () => {
      nodesStore.getState().update("b1", { title: "Sprint" });
      const result = await call("batman", "delete_board_card", { card: "c1" });
      expect(result.isError).toBeUndefined();
      expect(textOf(result)).toBe('"Docs" deleted from To do of Sprint. The user can put it back with Undo.');
      expect(titles("b1", "todo")).toEqual(["Login"]);
      expect(cardOf("c1")).toBeUndefined();
      expect(moveCardWithGithub).not.toHaveBeenCalled();
      expect(agentChanged).toHaveBeenCalledTimes(1);
      expect(told()).toMatchObject({ agentId: "batman", workspaceId: "w1", nodeId: "b1", text: { who: "batman", what: "Docs", did: "deleted from Sprint" } });
      expect(await told().undo!()).toEqual({ done: true });
      expect(boardOf("b1")).toEqual({ ...freshBoard(), title: "Sprint" });

      // By title, from the second place: it goes back to the second place.
      expect(textOf(await call("batman", "delete_board_card", { card: " login " }))).toBe('"Login" deleted from To do of Sprint. The user can put it back with Undo.');
      expect(titles("b1", "todo")).toEqual(["Docs"]);
      expect(await told().undo!()).toEqual({ done: true });
      expect(boardOf("b1")).toEqual({ ...freshBoard(), title: "Sprint" });
      // A board with no name is the Kanban the user sees.
      nodesStore.getState().update("b1", { title: undefined });
      expect(textOf(await call("batman", "delete_board_card", { card: "c2" }))).toContain("of Kanban.");
      expect(told().text).toEqual({ who: "batman", what: "Login", did: "deleted from Kanban" });
    });

    it("puts a card back at the index it had, in a column where others came since", async () => {
      await call("batman", "delete_board_card", { card: "c1" });
      nodesStore.getState().update("b1", { cards: { ...boardOf("b1").cards, c9: { id: "c9", title: "New", notes: "", priority: "none" } }, columns: boardOf("b1").columns.map((c) => (c.id === "todo" ? { ...c, cardIds: ["c9", "c2"] } : c)) });
      expect(await told().undo!()).toEqual({ done: true });
      expect(titles("b1", "todo")).toEqual(["Docs", "New", "Login"]);
    });

    it("refuses an unknown card, a board not wired and no board at all, and leaves the board as it was", async () => {
      const unknown = await call("batman", "delete_board_card", { card: "nope" });
      expect(unknown.isError).toBe(true);
      expect(textOf(unknown)).toBe('No card "nope" on the boards wired to you (read the ids with linked_boards).');
      const elsewhere = await call("batman", "delete_board_card", { card: "c1", board: "b9" });
      expect(elsewhere.isError).toBe(true);
      expect(textOf(elsewhere)).toBe('"b9" is not wired to you. Wired: b1.');
      expect((await call("batman", "delete_board_card", {})).isError).toBe(true);
      expect(boardOf("b1")).toEqual(freshBoard());
      expect(agentChanged).not.toHaveBeenCalled();
      // Another agent's board is out of reach.
      const out = await call("cyborg", "delete_board_card", { card: "c1" });
      expect(out.isError).toBe(true);
      expect(textOf(out)).toContain("No Kanban board is wired to you");
      expect(titles("b1", "todo")).toEqual(["Docs", "Login"]);
    });

    it("looks on the board named when several are wired", async () => {
      wire("batman", "b2");
      // c1 is on both boards: the first takes it, unless the other is named.
      await call("batman", "delete_board_card", { card: "c1", board: "b2" });
      expect(titles("b2", "todo")).toEqual(["Login"]);
      expect(titles("b1", "todo")).toEqual(["Docs", "Login"]);
      expect(told()).toMatchObject({ nodeId: "b2" });
    });

    it("leaves a linked GitHub issue as it is: no gh call, and says the card comes back at the next Sync", async () => {
      const commands: string[] = [];
      mockIPC((command) => void commands.push(command));
      try {
        nodesStore.getState().update("b1", linkedDocs());
        const result = await call("batman", "delete_board_card", { card: "c1" });
        expect(result.isError).toBeUndefined();
        expect(textOf(result)).toContain(
          "It is linked to GitHub issue acme/app#7: the issue stays as it is, never closed, so the card comes back at the user's next Sync while the issue is open or was closed in the last 30 days.",
        );
        expect(cardOf("c1")).toBeUndefined();
        expect(commands.filter((command) => command.startsWith("github_"))).toEqual([]);
        expect(moveCardWithGithub).not.toHaveBeenCalled();
        // A card with no issue says nothing of one.
        expect(textOf(await call("batman", "delete_board_card", { card: "c2" }))).not.toContain("GitHub");
      } finally {
        mockIPC(() => undefined);
      }
    });

    it("takes a Sync's twin of the card away with the Undo, and gives the original its id back", async () => {
      nodesStore.getState().update("b1", linkedDocs());
      await call("batman", "delete_board_card", { card: "c1" });
      // The user's Sync: the issue is still open, so a new card is made for it.
      nodesStore.getState().update("b1", {
        cards: { ...boardOf("b1").cards, twin: { id: "twin", title: "Docs", notes: "Write the README", priority: "none", github: issue } },
        columns: boardOf("b1").columns.map((c) => (c.id === "todo" ? { ...c, cardIds: [...c.cardIds, "twin"] } : c)),
      });
      expect(await told().undo!()).toEqual({ done: true });
      expect(Object.keys(boardOf("b1").cards).sort()).toEqual(["c1", "c2"]);
      expect(titles("b1", "todo")).toEqual(["Docs", "Login"]);
      expect(cardOf("c1")).toEqual(linkedDocs().cards.c1);
    });

    it("shares what an Undo knows with the user's own deletes: a card the user deleted and put back is no twin", async () => {
      nodesStore.getState().update("b1", linkedDocs());
      await call("batman", "delete_board_card", { card: "c1" });
      const agentUndo = told().undo!;
      // The user's Sync made a card for the issue; they delete it from the board's menu, then take that back.
      nodesStore.getState().update("b1", {
        cards: { ...boardOf("b1").cards, twin: { id: "twin", title: "Docs", notes: "", priority: "none", github: issue } },
        columns: boardOf("b1").columns.map((c) => (c.id === "todo" ? { ...c, cardIds: [...c.cardIds, "twin"] } : c)),
      });
      const users = removeCardUndoable("b1", "twin")!;
      expect(users.restore()).toBe("back");
      expect(await agentUndo()).toEqual({ done: true });
      expect(Object.keys(boardOf("b1").cards).sort()).toEqual(["c1", "c2", "twin"]);
    });

    it("deletes a card a sub-agent carries, and says its report will find no card", async () => {
      nodesStore.getState().update("cyborg", { forCards: [{ board: "b1", card: "c2" }] });
      nodesStore.getState().update("b1", { cards: { ...boardOf("b1").cards, c2: { ...cardOf("c2"), agent: "cyborg" } } });
      terminalStatusStore.getState().set("cyborg", { state: "running" });
      try {
        const result = await call("batman", "delete_board_card", { card: "c2" });
        expect(result.isError).toBeUndefined();
        expect(textOf(result)).toContain('"Login" deleted from To do');
        expect(textOf(result)).toContain('cyborg works on "Login" as the card it carries: its report will find no card to move.');
        expect(cardOf("c2")).toBeUndefined();
        // Its report finds nothing to move, and fails nowhere.
        expect(carriedCardReported("cyborg", "termine", "Done")).toEqual({ line: "", answer: "" });
        expect(cardOf("c2")).toBeUndefined();
        // Put back, the card is its again.
        expect(await told().undo!()).toEqual({ done: true });
        expect(cardOf("c2")).toMatchObject({ title: "Login", agent: "cyborg" });
      } finally {
        nodesStore.getState().update("cyborg", { forCards: undefined });
        terminalStatusStore.getState().remove("cyborg");
      }
    });

    it("does not name a carrier for a card nobody carries", async () => {
      expect(textOf(await call("batman", "delete_board_card", { card: "c1" }))).not.toContain("carries");
    });

    it("has nothing to put back twice, and says why when it cannot", async () => {
      await call("batman", "delete_board_card", { card: "c1" });
      const undo = told().undo!;
      expect(await undo()).toEqual({ done: true });
      // Already back: nothing to do, and the card is not doubled.
      expect(await undo()).toEqual({ done: true });
      expect(titles("b1", "todo")).toEqual(["Docs", "Login"]);

      // The column it stood in is gone since: it stays deleted.
      await call("batman", "delete_board_card", { card: "c1" });
      nodesStore.getState().update("b1", { columns: boardOf("b1").columns.filter((c) => c.id !== "todo"), cards: {} });
      expect(await told().undo!()).toEqual({ done: false, why: "Its column is gone" });
      expect(cardOf("c1")).toBeUndefined();
      expect(boardOf("b1").columns.map((c) => c.id)).toEqual(["doing", "done"]);

      // The board itself is gone.
      nodesStore.getState().update("b1", freshBoard());
      await call("batman", "delete_board_card", { card: "c1" });
      const record = nodesStore.getState().nodes.b1;
      nodesStore.setState((state) => ({ nodes: Object.fromEntries(Object.entries(state.nodes).filter(([id]) => id !== "b1")) }));
      try {
        expect(await told().undo!()).toEqual({ done: false, why: "The board is gone" });
      } finally {
        nodesStore.setState((state) => ({ nodes: { ...state.nodes, b1: record } }));
      }
    });
  });

  describe("add_board_column, update_board_column and delete_board_column", () => {
    const told = () => vi.mocked(agentChanged).mock.calls[vi.mocked(agentChanged).mock.calls.length - 1][0] as AgentChange;
    const order = (board = "b1") => boardOf(board).columns.map((c) => c.title);
    const columnId = (title: string, board = "b1") => boardOf(board).columns.find((c) => c.title === title)!.id;
    const issue = { repo: "acme/app", number: 7, url: "https://github.com/acme/app/issues/7", state: "open" } as const;
    type Spec = { name: string; description: string; inputSchema: { required?: string[]; properties: Record<string, unknown> } };

    beforeEach(() => void wire("batman", "b1"));

    it("are listed with their arguments, to an agent and to a Fleet", async () => {
      const list = (await answer({ callId: 1, nodeId: "batman", method: "tools/list", params: {} })) as { tools: Spec[] };
      const tool = (name: string) => list.tools.find((x) => x.name === name)!;
      expect(tool("add_board_column").inputSchema.required).toEqual(["title"]);
      expect(Object.keys(tool("add_board_column").inputSchema.properties)).toEqual(["title", "position", "board"]);
      expect(tool("update_board_column").inputSchema.required).toEqual(["column"]);
      expect(Object.keys(tool("update_board_column").inputSchema.properties)).toEqual(["column", "title", "position", "board"]);
      expect(tool("delete_board_column").inputSchema.required).toEqual(["column"]);
      expect(Object.keys(tool("delete_board_column").inputSchema.properties)).toEqual(["column", "move_cards_to", "board"]);
      expect(tool("delete_board_column").description).toContain("last column cannot be deleted");
      for (const name of ["add_board_column", "update_board_column", "delete_board_column"]) expect((await names("chef")).filter((x) => x === name), name).toHaveLength(1);
    });

    it("adds a column at the end or at a place, tells the user once, and takes it away with the Undo while it is empty", async () => {
      const result = await call("batman", "add_board_column", { title: "  Review\n" });
      expect(result.isError).toBeUndefined();
      expect(textOf(result)).toMatch(/^Column "Review" added to Kanban, at position 4 \(id [0-9a-f-]{36}\)\. Its columns now: To do, In progress, Done, Review\.$/);
      expect(order()).toEqual(["To do", "In progress", "Done", "Review"]);
      expect(boardOf("b1").columns[3].cardIds).toEqual([]);
      expect(agentChanged).toHaveBeenCalledTimes(1);
      expect(told()).toMatchObject({ agentId: "batman", workspaceId: "w1", nodeId: "b1", text: { who: "batman", what: "Review", did: "added the column" } });
      expect(await told().undo!()).toEqual({ done: true });
      expect(boardOf("b1")).toEqual(freshBoard());
      // Taken away already: nothing to take back.
      expect(await told().undo!()).toEqual({ done: true });

      expect(textOf(await call("batman", "add_board_column", { title: "Ideas", position: 1 }))).toContain('added to Kanban, at position 1');
      expect(order()).toEqual(["Ideas", "To do", "In progress", "Done"]);
      expect(textOf(await call("batman", "add_board_column", { title: "Later", position: 3 }))).toContain("at position 3");
      expect(order()).toEqual(["Ideas", "To do", "Later", "In progress", "Done"]);
      // Past the end is the end.
      expect(textOf(await call("batman", "add_board_column", { title: "Last", position: 99 }))).toContain("at position 6");
      expect(order()[5]).toBe("Last");
      expect(boardOf("b1").cards).toEqual(freshBoard().cards);
    });

    it("keeps an added column that holds cards since, and says so", async () => {
      await call("batman", "add_board_column", { title: "Review" });
      const review = columnId("Review");
      nodesStore.getState().update("b1", { columns: boardOf("b1").columns.map((c) => ({ ...c, cardIds: c.id === review ? ["c1"] : c.cardIds.filter((id) => id !== "c1") })) });
      expect(await told().undo!()).toEqual({ done: false, why: "It holds cards now" });
      expect(order()).toContain("Review");
      // The board itself is gone.
      const record = nodesStore.getState().nodes.b1;
      nodesStore.setState((state) => ({ nodes: Object.fromEntries(Object.entries(state.nodes).filter(([id]) => id !== "b1")) }));
      try {
        expect(await told().undo!()).toEqual({ done: false, why: "The board is gone" });
      } finally {
        nodesStore.setState((state) => ({ nodes: { ...state.nodes, b1: record } }));
      }
    });

    it("refuses a missing title, a title another column holds (case aside), a bad position and an unwired board", async () => {
      const taken = await call("batman", "add_board_column", { title: " in PROGRESS " });
      expect(taken.isError).toBe(true);
      expect(textOf(taken)).toBe('The board already has a column titled "In progress" (id doing): a board\'s column titles are unique, so pick another.');
      for (const title of ["", "   ", undefined]) {
        const empty = await call("batman", "add_board_column", { title });
        expect(empty.isError).toBe(true);
        expect(textOf(empty)).toBe("Give the column a title: one line of text.");
      }
      const position = await call("batman", "add_board_column", { title: "Review", position: 0 });
      expect(position.isError).toBe(true);
      expect(textOf(position)).toContain("not a position");
      const elsewhere = await call("batman", "add_board_column", { title: "Review", board: "b9" });
      expect(textOf(elsewhere)).toBe('"b9" is not wired to you. Wired: b1.');
      expect(boardOf("b1")).toEqual(freshBoard());
      expect(agentChanged).not.toHaveBeenCalled();
      // Another agent's board is out of reach; a title is one line, clipped.
      expect(textOf(await call("cyborg", "add_board_column", { title: "x" }))).toContain("No Kanban board is wired to you");
      await call("batman", "add_board_column", { title: `${"long ".repeat(40)}` });
      expect(boardOf("b1").columns[3].title.length).toBeLessThanOrEqual(80);
    });

    it("asks which board when several are wired, and adds to the one named", async () => {
      wire("batman", "b2");
      const which = await call("batman", "add_board_column", { title: "Review" });
      expect(which.isError).toBe(true);
      expect(textOf(which)).toContain("b1, b2");
      expect(textOf(await call("batman", "add_board_column", { title: "Review", board: "b2" }))).toContain("added to Kanban");
      expect(order("b2")).toContain("Review");
      expect(order("b1")).not.toContain("Review");
      expect(told()).toMatchObject({ nodeId: "b2" });
    });

    it("renames and moves a column, by its id or its title, tells the user once, and the Undo puts both back", async () => {
      const renamed = await call("batman", "update_board_column", { column: "doing", title: "Review" });
      expect(renamed.isError).toBeUndefined();
      expect(textOf(renamed)).toBe('Column "In progress" of Kanban renamed to "Review". Its columns now: To do, Review, Done.');
      expect(told().text).toEqual({ who: "batman", what: "Review", did: "renamed the column, was In progress" });
      expect(await told().undo!()).toEqual({ done: true });
      expect(boardOf("b1")).toEqual(freshBoard());

      // By title, case aside; a move alone.
      const moved = await call("batman", "update_board_column", { column: " DONE ", position: 1 });
      expect(textOf(moved)).toBe('Column "Done" of Kanban moved to position 1. Its columns now: Done, To do, In progress.');
      expect(told().text).toEqual({ who: "batman", what: "Done", did: "moved the column" });
      expect(await told().undo!()).toEqual({ done: true });
      expect(boardOf("b1")).toEqual(freshBoard());

      // Both at once, one toast and one Undo.
      const both = await call("batman", "update_board_column", { column: "To do", title: "Backlog", position: 2 });
      expect(textOf(both)).toBe('Column "To do" of Kanban renamed to "Backlog" and moved to position 2. Its columns now: In progress, Backlog, Done.');
      expect(agentChanged).toHaveBeenCalledTimes(3);
      expect(told().text).toEqual({ who: "batman", what: "Backlog", did: "renamed and moved the column, was To do" });
      expect(boardOf("b1").columns[1].cardIds).toEqual(["c1", "c2"]);
      expect(await told().undo!()).toEqual({ done: true });
      expect(boardOf("b1")).toEqual(freshBoard());
      // A place past the end is the end.
      await call("batman", "update_board_column", { column: "todo", position: 99 });
      expect(order()).toEqual(["In progress", "Done", "To do"]);
    });

    it("takes back only what still stands as the agent left it", async () => {
      await call("batman", "update_board_column", { column: "todo", title: "Backlog", position: 3 });
      // The user renamed it again and put another column in its place meanwhile.
      nodesStore.getState().update("b1", { columns: boardOf("b1").columns.map((c) => (c.id === "todo" ? { ...c, title: "Mine" } : c)) });
      expect(await told().undo!()).toEqual({ done: false, why: "Renamed since, or its name is taken" });
      // The move still stood as the agent left it, so it went back.
      expect(order()).toEqual(["Mine", "In progress", "Done"]);
      // Same, moved again since.
      nodesStore.getState().update("b1", freshBoard());
      await call("batman", "update_board_column", { column: "todo", title: "Backlog", position: 3 });
      nodesStore.getState().update("b1", { columns: [boardOf("b1").columns[2], boardOf("b1").columns[0], boardOf("b1").columns[1]] });
      expect(await told().undo!()).toEqual({ done: false, why: "Moved again since" });
      expect(order()).toEqual(["To do", "In progress", "Done"]);
      // Its old title is another column's now: it keeps the new one.
      nodesStore.getState().update("b1", freshBoard());
      await call("batman", "update_board_column", { column: "doing", title: "Review" });
      nodesStore.getState().update("b1", { columns: boardOf("b1").columns.map((c) => (c.id === "done" ? { ...c, title: "in progress" } : c)) });
      expect((await told().undo!()).done).toBe(false);
      expect(order()).toEqual(["To do", "Review", "in progress"]);
      // The column is gone.
      nodesStore.getState().update("b1", freshBoard());
      await call("batman", "update_board_column", { column: "doing", title: "Review" });
      nodesStore.getState().update("b1", { columns: boardOf("b1").columns.filter((c) => c.id !== "doing") });
      expect(await told().undo!()).toEqual({ done: false, why: "The column is gone" });
    });

    it("refuses a change that changes nothing, a title another column holds, and a column unknown or named twice", async () => {
      const nothing = await call("batman", "update_board_column", { column: "todo" });
      expect(textOf(nothing)).toBe("Nothing to change: give a title, a position, or both.");
      expect(nothing.isError).toBe(true);
      expect(textOf(await call("batman", "update_board_column", { column: "todo", title: "To do", position: 1 }))).toBe('Column "To do" already has that title and place: nothing was changed.');
      expect(textOf(await call("batman", "update_board_column", { column: "todo", position: 99 }))).toContain("moved to position 3");
      expect(textOf(await call("batman", "update_board_column", { column: "todo", position: 99 }))).toContain("already has that title and place");
      const taken = await call("batman", "update_board_column", { column: "todo", title: "done" });
      expect(textOf(taken)).toBe('The board already has a column titled "Done" (id done): a board\'s column titles are unique, so pick another.');
      expect(taken.isError).toBe(true);
      // A different case of its own title is a rename, not a clash.
      expect(textOf(await call("batman", "update_board_column", { column: "doing", title: "in progress" }))).toContain('renamed to "in progress"');
      const unknown = await call("batman", "update_board_column", { column: "nope", title: "x" });
      expect(unknown.isError).toBe(true);
      expect(textOf(unknown)).toBe('No column "nope" on a board wired to you. The columns: in progress (doing), Done (done), To do (todo).');
      expect((await call("batman", "update_board_column", { title: "x" })).isError).toBe(true);
      expect((await call("batman", "update_board_column", { column: "todo", title: 5 })).isError).toBe(true);
      expect(textOf(await call("batman", "update_board_column", { column: "todo", title: "  " }))).toBe("Give the column a title: one line of text.");
      expect(textOf(await call("batman", "update_board_column", { column: "todo", title: "x", board: "b9" }))).toBe('"b9" is not wired to you. Wired: b1.');
      // Two columns of one name, which the user made: named by its id.
      nodesStore.getState().update("b1", { columns: boardOf("b1").columns.map((c) => (c.id === "done" ? { ...c, title: "To do" } : c)) });
      const twice = await call("batman", "update_board_column", { column: "to do", title: "x" });
      expect(textOf(twice)).toBe('More than one column is titled "to do": name it by its id (done, todo).');
      expect(twice.isError).toBe(true);
      // Two boards wired, one name on both: the board named settles it.
      nodesStore.getState().update("b1", freshBoard());
      wire("batman", "b2");
      expect(textOf(await call("batman", "update_board_column", { column: "Done", title: "Shipped" }))).toContain('More than one column is titled "Done"');
      expect(textOf(await call("batman", "update_board_column", { column: "Done", title: "Shipped", board: "b2" }))).toContain('renamed to "Shipped"');
      expect(order("b2")).toEqual(["To do", "In progress", "Shipped"]);
      expect(order("b1")).toEqual(["To do", "In progress", "Done"]);
    });

    it("deletes a column with its cards, tells the user once, and the Undo puts it back as the user's own delete does", async () => {
      const result = await call("batman", "delete_board_column", { column: "To do" });
      expect(result.isError).toBeUndefined();
      expect(textOf(result)).toBe('Column "To do" deleted from Kanban with its 2 cards. The user can put it back with Undo.');
      expect(order()).toEqual(["In progress", "Done"]);
      expect(boardOf("b1").cards).toEqual({});
      expect(moveCardWithGithub).not.toHaveBeenCalled();
      expect(agentChanged).toHaveBeenCalledTimes(1);
      expect(told()).toMatchObject({ agentId: "batman", workspaceId: "w1", nodeId: "b1", text: { who: "batman", what: "To do", did: "deleted the column, 2 cards with it" } });
      expect(await told().undo!()).toEqual({ done: true });
      expect(boardOf("b1")).toEqual(freshBoard());
      // Back already: nothing to put back, and nothing doubled.
      expect(await told().undo!()).toEqual({ done: true });
      expect(boardOf("b1")).toEqual(freshBoard());

      // An empty one says no cards; by id too.
      expect(textOf(await call("batman", "delete_board_column", { column: "doing" }))).toBe('Column "In progress" deleted from Kanban. The user can put it back with Undo.');
      expect(told().text).toEqual({ who: "batman", what: "In progress", did: "deleted the column" });
      expect(await told().undo!()).toEqual({ done: true });
      expect(order()).toEqual(["To do", "In progress", "Done"]);
      // The board itself is gone.
      await call("batman", "delete_board_column", { column: "doing" });
      const record = nodesStore.getState().nodes.b1;
      nodesStore.setState((state) => ({ nodes: Object.fromEntries(Object.entries(state.nodes).filter(([id]) => id !== "b1")) }));
      try {
        expect(await told().undo!()).toEqual({ done: false, why: "The board is gone" });
      } finally {
        nodesStore.setState((state) => ({ nodes: { ...state.nodes, b1: record } }));
      }
    });

    it("keeps the board's last column, and refuses a move_cards_to that is the column itself or unknown", async () => {
      const solo: KanbanPayload = { columns: [{ id: "only", title: "Only", cardIds: ["c1"] }], cards: { c1: freshBoard().cards.c1 } };
      nodesStore.getState().update("b1", solo);
      const last = await call("batman", "delete_board_column", { column: "only" });
      expect(last.isError).toBe(true);
      expect(textOf(last)).toBe('"Only" is the board\'s last column, and a board keeps at least one: add another column first, or leave it.');
      expect(boardOf("b1")).toEqual(solo);
      nodesStore.getState().update("b1", freshBoard());
      const same = await call("batman", "delete_board_column", { column: "todo", move_cards_to: "to do" });
      expect(same.isError).toBe(true);
      expect(textOf(same)).toContain('move_cards_to names "To do" itself');
      const unknown = await call("batman", "delete_board_column", { column: "todo", move_cards_to: "nope" });
      expect(unknown.isError).toBe(true);
      expect(textOf(unknown)).toBe('No column "nope" on a board wired to you. The columns: To do (todo), In progress (doing), Done (done).');
      expect((await call("batman", "delete_board_column", { column: "todo", move_cards_to: 4 })).isError).toBe(true);
      expect(boardOf("b1")).toEqual(freshBoard());
      expect(agentChanged).not.toHaveBeenCalled();
    });

    it("moves a column's cards to the end of another first, a linked issue following, and the Undo moves back those still there", async () => {
      nodesStore.getState().update("b1", { cards: { ...boardOf("b1").cards, c1: { ...boardOf("b1").cards.c1, github: issue } }, columns: boardOf("b1").columns.map((c) => (c.id === "doing" ? { ...c, cardIds: ["c3"] } : c)) });
      nodesStore.getState().update("b1", { cards: { ...boardOf("b1").cards, c3: { id: "c3", title: "Deploy", notes: "", priority: "none" } } });
      const before = JSON.parse(JSON.stringify(boardOf("b1"))) as KanbanPayload;
      const result = await call("batman", "delete_board_column", { column: "todo", move_cards_to: "In progress" });
      expect(result.isError).toBeUndefined();
      expect(textOf(result)).toBe('Column "To do" deleted from Kanban; its 2 cards moved to In progress. The user can put it back with Undo.');
      expect(order()).toEqual(["In progress", "Done"]);
      expect(titles("b1", "doing")).toEqual(["Deploy", "Docs", "Login"]);
      // The card with an issue goes through the board's own move, so that its issue follows; the other too, in order.
      expect(vi.mocked(moveCardWithGithub).mock.calls.map(([, card, column]) => [card, column])).toEqual([["c1", "doing"], ["c2", "doing"]]);
      expect(told().text).toEqual({ who: "batman", what: "To do", did: "deleted the column, 2 cards moved to In progress" });

      // The user moved one card on since: it stays where it is, the other goes back.
      nodesStore.getState().update("b1", { columns: boardOf("b1").columns.map((c) => (c.id === "doing" ? { ...c, cardIds: c.cardIds.filter((id) => id !== "c2") } : c.id === "done" ? { ...c, cardIds: ["c2"] } : c)) });
      vi.mocked(moveCardWithGithub).mockClear();
      expect(await told().undo!()).toEqual({ done: false, why: "1 card moved again since" });
      expect(vi.mocked(moveCardWithGithub).mock.calls.map(([, card, column]) => [card, column])).toEqual([["c1", "todo"]]);
      expect(boardOf("b1").columns.map((c) => c.cardIds)).toEqual([["c1"], ["c3"], ["c2"]]);
      expect(boardOf("b1").cards).toEqual(before.cards);
    });

    it("undoes a move of the cards whole when none was touched since", async () => {
      await call("batman", "delete_board_column", { column: "todo", move_cards_to: "done" });
      expect(titles("b1", "done")).toEqual(["Docs", "Login"]);
      expect(await told().undo!()).toEqual({ done: true });
      expect(boardOf("b1")).toEqual(freshBoard());
    });

    it("leaves the issues of the cards it deletes as they are, and says so, and names the agents carrying one", async () => {
      const commands: string[] = [];
      mockIPC((command) => void commands.push(command));
      nodesStore.getState().update("cyborg", { forCards: [{ board: "b1", card: "c2" }] });
      nodesStore.getState().update("b1", { cards: { ...boardOf("b1").cards, c1: { ...boardOf("b1").cards.c1, github: issue }, c2: { ...boardOf("b1").cards.c2, agent: "cyborg" } } });
      terminalStatusStore.getState().set("cyborg", { state: "running" });
      try {
        const result = await call("batman", "delete_board_column", { column: "todo" });
        expect(result.isError).toBeUndefined();
        expect(textOf(result)).toContain("A card of it is linked to a GitHub issue: the issue stays as it is, never closed, so the card comes back at the user's next Sync while the issue is open or was closed in the last 30 days.");
        expect(textOf(result)).toContain("Agents at work carry cards of it (cyborg): their reports will find no card to move.");
        expect(commands.filter((command) => command.startsWith("github_"))).toEqual([]);
        expect(moveCardWithGithub).not.toHaveBeenCalled();
        // Moved instead, nothing is deleted: nothing to say of either.
        expect(await told().undo!()).toEqual({ done: true });
        const moved = await call("batman", "delete_board_column", { column: "todo", move_cards_to: "done" });
        expect(textOf(moved)).not.toContain("linked to a GitHub issue");
        expect(textOf(moved)).not.toContain("Agents at work");
      } finally {
        mockIPC(() => undefined);
        nodesStore.getState().update("cyborg", { forCards: undefined });
        terminalStatusStore.getState().remove("cyborg");
      }
    });
  });

  describe("on a mission's board, which its Manager runs", () => {
    const task = (title: string, card: string) => ({ title, brief: "", budgetMin: 10, card });
    /** The mission's plan holds c1 for Cyborg; its queue holds c2; c3 is no task's. */
    const running = (): Mission => ({
      ...mission("en_cours", "b2"),
      plan: [{ ...task("Docs task", "c1"), agent: "cyborg" } as SubTask],
      queue: [task("Login task", "c2") as QueuedTask],
      members: [{ nodeId: "cyborg", name: "Cyborg", task: "Docs task" } as Member],
    });
    /** The change the last tool call told the user of. */
    const lastChange = () => vi.mocked(agentChanged).mock.calls[vi.mocked(agentChanged).mock.calls.length - 1][0] as AgentChange;
    const last = <T,>(list: readonly T[]): T => list[list.length - 1];
    /** What the mission's runner heard, line by line. */
    const heard = () => vi.mocked(notify).mock.calls.map(([who, line]) => ({ who, line }));

    beforeEach(() => {
      // The mission's own wires: its Fleet to its board, its board to its Manager, as `setUpBoard` draws them.
      wire("chef", "b2");
      wire("batman", "b2");
      nodesStore.getState().update("chef", { mission: running() });
    });

    it("lists it as editable to a Fleet and to an agent wired to it", async () => {
      for (const caller of ["chef", "batman"]) {
        const { boards } = JSON.parse(textOf(await call(caller, "linked_boards")));
        expect(boards, caller).toMatchObject([{ board: "b2", editable: true }]);
      }
    });

    it("lets an agent move a task's card, and tells the Manager once: the agent, the card, the task and what it may do", async () => {
      const result = await call("batman", "move_board_card", { card: "c1", column: "done" });
      expect(result.isError).toBeUndefined();
      expect(textOf(result)).toContain('"Docs" moved to Done.');
      expect(textOf(result)).toContain("it was told of your change");
      expect(titles("b2", "done")).toEqual(["Docs"]);
      expect(moveCardWithGithub).toHaveBeenCalledWith("b2", "c1", "done", undefined, "C:/code/batman");
      expect(heard()).toHaveLength(1);
      const { who, line } = heard()[0];
      expect(who).toBe("boss");
      expect(line).toContain('batman moved the card "Docs" to Done');
      expect(line).toContain('the task "Docs task", which Cyborg works on');
      expect(line).toContain("move the card back if you disagree");
      expect(line).toContain("stop its agent");
      // The user is told too, once, with an Undo that goes to the board.
      expect(agentChanged).toHaveBeenCalledTimes(1);
      expect(lastChange()).toMatchObject({ agentId: "batman", workspaceId: "w1", nodeId: "b2", text: { who: "batman", what: "Docs", did: "moved to Done" } });
      expect(lastChange().undo).toBeTypeOf("function");
    });

    it("lets an agent add a card, and tells the Manager that no task handles it", async () => {
      const result = await call("batman", "add_board_card", { title: "Sneak in", column: "doing" });
      expect(result.isError).toBeUndefined();
      expect(titles("b2", "doing")).toEqual(["Sneak in"]);
      expect(heard()).toEqual([{ who: "boss", line: expect.stringContaining('batman added the card "Sneak in" to In progress on your board.') }]);
      expect(heard()[0].line).toContain("No task of the mission handles that card.");
      expect(lastChange().text).toEqual({ who: "batman", what: "Sneak in", did: "added to In progress" });
    });

    it("tells of a waiting task's card moved to Done: the queue will drop it", async () => {
      expect(textOf(await call("chef", "move_board_card", { card: "c2", column: "done" }))).toContain('"Login" moved to Done.');
      // The runner is the Manager, whoever the actor: the Fleet's own change on a mission a Manager runs is told too.
      const { who, line } = heard()[0];
      expect(who).toBe("boss");
      expect(line).toContain('Chef moved the card "Login" to Done');
      expect(line).toContain('the task "Login task", which still waits in the queue');
      expect(line).toContain("the queue drops that task");
    });

    it("tells a mission run the old way to its Fleet, unless the Fleet made the change", async () => {
      nodesStore.getState().update("chef", { mission: { ...running(), manager: undefined } });
      await call("batman", "move_board_card", { card: "c1", column: "doing" });
      expect(heard().map((h) => h.who)).toEqual(["chef"]);
      vi.mocked(notify).mockClear();
      await call("chef", "move_board_card", { card: "c1", column: "done" });
      expect(heard()).toEqual([]);
      // The user still hears of it.
      expect(agentChanged).toHaveBeenCalledTimes(2);
    });

    it("takes a move back with the Undo, if the card still stands where the agent put it, and tells the Manager the user undid it", async () => {
      await call("batman", "move_board_card", { card: "c2", column: "doing" });
      vi.mocked(notify).mockClear();
      expect(await lastChange().undo!()).toEqual({ done: true });
      expect(titles("b2", "todo")).toEqual(["Docs", "Login"]);
      expect(titles("b2", "doing")).toEqual([]);
      expect(moveCardWithGithub).toHaveBeenLastCalledWith("b2", "c2", "todo", 1, "C:/code/batman");
      expect(heard()).toEqual([{ who: "boss", line: expect.stringContaining('The user undid batman\'s change to the card "Login" (task "Login task")') }]);
    });

    it("keeps a card moved again since, and says so", async () => {
      await call("batman", "move_board_card", { card: "c1", column: "doing" });
      nodesStore.getState().update("b2", { columns: boardOf("b2").columns.map((c) => ({ ...c, cardIds: c.id === "done" ? ["c1"] : c.cardIds.filter((id) => id !== "c1") })) });
      vi.mocked(notify).mockClear();
      const outcome = await lastChange().undo!();
      expect(outcome).toEqual({ done: false, why: "Moved again since" });
      expect(titles("b2", "done")).toEqual(["Docs"]);
      expect(heard()).toEqual([]);
    });

    it("removes an added card with the Undo while it is as the agent made it, and keeps it once it changed", async () => {
      await call("batman", "add_board_card", { title: "Sneak in" });
      expect(await lastChange().undo!()).toEqual({ done: true });
      expect(titles("b2", "todo")).toEqual(["Docs", "Login"]);
      expect(heard()[heard().length - 1].line).toContain('The user undid batman\'s change to the card "Sneak in"');

      await call("batman", "add_board_card", { title: "Keep me" });
      const added = last(boardOf("b2").columns[0].cardIds);
      nodesStore.getState().update("b2", { cards: { ...boardOf("b2").cards, [added]: { ...boardOf("b2").cards[added], notes: "the user wrote this" } } });
      expect(await lastChange().undo!()).toEqual({ done: false, why: "Changed since" });
      expect(titles("b2", "todo")).toEqual(["Docs", "Login", "Keep me"]);
    });

    it("keeps an added card the user or the Manager dragged to another column since", async () => {
      await call("batman", "add_board_card", { title: "Dragged" });
      const added = last(boardOf("b2").columns[0].cardIds);
      nodesStore.getState().update("b2", { columns: boardOf("b2").columns.map((c) => ({ ...c, cardIds: c.id === "doing" ? [added] : c.cardIds.filter((id) => id !== added) })) });
      vi.mocked(notify).mockClear();
      expect(await lastChange().undo!()).toEqual({ done: false, why: "Moved again since" });
      expect(titles("b2", "doing")).toEqual(["Dragged"]);
      expect(heard()).toEqual([]);
    });

    it("runs the Undo of an add whose card is gone already as done, with nothing to tell", async () => {
      await call("batman", "add_board_card", { title: "Short lived" });
      const added = last(boardOf("b2").columns[0].cardIds);
      const { [added]: _gone, ...cards } = boardOf("b2").cards;
      nodesStore.getState().update("b2", { cards, columns: boardOf("b2").columns.map((c) => ({ ...c, cardIds: c.cardIds.filter((id) => id !== added) })) });
      vi.mocked(notify).mockClear();
      expect(await lastChange().undo!()).toEqual({ done: true });
      expect(heard()).toEqual([]);
    });

    it("tells the Manager of an edit in one line that lists the fields, in words, and takes the user's Undo back to it", async () => {
      const result = await call("batman", "update_board_card", { card: "c1", title: "Docs v2", priority: "low" });
      expect(result.isError).toBeUndefined();
      expect(textOf(result)).toContain('"Docs v2" updated (title, priority).');
      expect(textOf(result)).toContain("it was told of your edit");
      expect(heard()).toHaveLength(1);
      const { who, line } = heard()[0];
      expect(who).toBe("boss");
      expect(line).toContain('batman edited the card "Docs v2" on your board (title, priority).');
      expect(line).toContain('the task "Docs task", which Cyborg works on');
      expect(line).toContain("change the card back if you disagree");
      // The Manager lacks the tool that edits a card, and any that moves one: it is told in words.
      expect(line).not.toContain("update_board_card");
      expect(line).not.toContain("move the card back");
      expect(lastChange().text).toEqual({ who: "batman", what: "Docs v2", did: "edited its title, priority" });
      expect(boardOf("b2").cards.c1).toMatchObject({ title: "Docs v2", priority: "low" });

      vi.mocked(notify).mockClear();
      expect(await lastChange().undo!()).toEqual({ done: true });
      expect(heard()).toEqual([{ who: "boss", line: expect.stringContaining('The user undid batman\'s change to the card "Docs v2" (task "Docs task"): it is as it was before.') }]);
    });

    it("tells a waiting task's edit as an edit, and a part-undone one as part-undone", async () => {
      await call("batman", "update_board_card", { card: "c2", notes: "more detail", due: "2026-12-24" });
      expect(heard()[0].line).toContain('the task "Login task", which still waits in the queue');
      expect(heard()[0].line).toContain("change the card back if you disagree");
      expect(heard()[0].line).toContain("(notes, due date)");
      nodesStore.getState().update("b2", { cards: { ...boardOf("b2").cards, c2: { ...boardOf("b2").cards.c2, notes: "the user's" } } });
      vi.mocked(notify).mockClear();
      expect(await lastChange().undo!()).toEqual({ done: false, why: "Its notes changed since" });
      expect(heard()).toHaveLength(1);
      expect(heard()[0].line).toContain("but its notes had been changed again since and stays as they are");
      expect(heard()[0].line).not.toContain("it is as it was before");
      // Nothing went back at all: the Manager hears nothing.
      await call("batman", "update_board_card", { card: "c2", notes: "again" });
      nodesStore.getState().update("b2", { cards: { ...boardOf("b2").cards, c2: { ...boardOf("b2").cards.c2, notes: "the user's again" } } });
      vi.mocked(notify).mockClear();
      expect((await lastChange().undo!()).done).toBe(false);
      expect(heard()).toEqual([]);
    });

    it("refuses a bad edit on a mission's board without telling the Manager", async () => {
      expect((await call("batman", "update_board_card", { card: "c1", due: "soon" })).isError).toBe(true);
      expect((await call("batman", "update_board_card", { card: "c1" })).isError).toBe(true);
      expect(heard()).toEqual([]);
      expect(agentChanged).not.toHaveBeenCalled();
    });

    it("tells the Manager of a deleted task card in one line that ends with the way back, and keeps the card and its task", async () => {
      const result = await call("batman", "delete_board_card", { card: "c1" });
      expect(result.isError).toBeUndefined();
      expect(textOf(result)).toContain('"Docs" deleted from To do of Kanban.');
      expect(textOf(result)).toContain("it was told of your delete");
      expect(titles("b2", "todo")).toEqual(["Login"]);
      expect(heard()).toHaveLength(1);
      const { who, line } = heard()[0];
      expect(who).toBe("boss");
      expect(line).toContain('batman deleted the card "Docs" from your board');
      expect(line).toContain('the task "Docs task", which Cyborg works on');
      expect(line.endsWith('restore_board_card "c1" brings it back.')).toBe(true);
      // Told to the user too, once, with an Undo.
      expect(agentChanged).toHaveBeenCalledTimes(1);
      expect(lastChange()).toMatchObject({ agentId: "batman", workspaceId: "w1", nodeId: "b2", text: { who: "batman", what: "Docs", did: "deleted from Kanban" } });
      // What a later `restore_board_card` needs: the card as it was, and where it stood.
      expect(cardSnapshot("c1")).toMatchObject({ fleetId: "chef", boardId: "b2", card: freshBoard().cards.c1, columnId: "todo", index: 0 });
    });

    it("tells a waiting task's deleted card: the task stays in the queue, and its snapshot survives the card", async () => {
      await call("batman", "delete_board_card", { card: "c2" });
      const { line } = heard()[0];
      expect(line).toContain('batman deleted the card "Login" from your board');
      expect(line).toContain('the task "Login task", which still waits in the queue');
      expect(line).toContain("starts as usual, without its card");
      expect(line.endsWith('restore_board_card "c2" brings it back.')).toBe(true);
      expect(cardSnapshot("c2")).toMatchObject({ card: freshBoard().cards.c2, columnId: "todo", index: 1, waiting: [{ title: "Login task", card: "c2" }] });
      expect((boardOf("b2").cards.c2 as unknown)).toBeUndefined();
    });

    it("tells that no task handles a deleted card nobody planned for", async () => {
      await call("batman", "add_board_card", { title: "Loose end" });
      const added = last(boardOf("b2").columns[0].cardIds);
      vi.mocked(notify).mockClear();
      await call("batman", "delete_board_card", { card: added });
      const { line } = heard()[0];
      expect(line).toContain('deleted the card "Loose end" from your board');
      expect(line).toContain("No task of the mission handles that card.");
      expect(line).toContain(`restore_board_card "${added}" brings it back.`);
    });

    it("takes the delete back with the Undo, and tells the Manager the user undid it", async () => {
      await call("batman", "delete_board_card", { card: "c1" });
      vi.mocked(notify).mockClear();
      expect(await lastChange().undo!()).toEqual({ done: true });
      expect(titles("b2", "todo")).toEqual(["Docs", "Login"]);
      expect(heard()).toEqual([{ who: "boss", line: expect.stringContaining('The user undid batman\'s change to the card "Docs" (task "Docs task")') }]);
      // Back already (the Manager put it back): nothing to tell.
      vi.mocked(notify).mockClear();
      expect(await lastChange().undo!()).toEqual({ done: true });
      expect(heard()).toEqual([]);
    });

    it("lets a Fleet wired to the mission's board delete a card too, and tells the user once", async () => {
      const result = await call("chef", "delete_board_card", { card: "c1" });
      expect(result.isError).toBeUndefined();
      expect(titles("b2", "todo")).toEqual(["Login"]);
      expect(agentChanged).toHaveBeenCalledTimes(1);
    });

    it("keeps the Manager's own move_card and the Fleet's board as they were: nobody is told", async () => {
      expect(textOf(await call("boss", "move_card", { card: "c1", column: "done" }))).toContain('"Docs" moved to Done');
      expect(titles("b2", "done")).toEqual(["Docs"]);
      expect(textOf(await call("chef", "move_card", { card: "c1", column: "done" }))).toBe("This tool is for a mission's Manager.");
      expect(notify).not.toHaveBeenCalled();
      expect(agentChanged).not.toHaveBeenCalled();
    });

    it("works a board once its mission is finished, and one the mission does not run, with nobody to tell", async () => {
      nodesStore.getState().update("chef", { mission: mission("terminee", "b2") });
      expect(textOf(await call("batman", "move_board_card", { card: "c1", column: "done" }))).toBe('"Docs" moved to Done.');
      wire("batman", "b1");
      nodesStore.getState().update("chef", { mission: mission("en_cours", "b2") });
      const free = await call("batman", "add_board_card", { title: "Free", board: "b1" });
      expect(textOf(free)).toContain("added to To do");
      expect(textOf(free)).not.toContain("Manager");
      expect(notify).not.toHaveBeenCalled();
      // Told to the user all the same: an Undo for each.
      expect(agentChanged).toHaveBeenCalledTimes(2);
    });

    describe("its columns", () => {
      const lay = (columns: KanbanPayload["columns"]) => nodesStore.getState().update("b2", { columns, cards: freshBoard().cards, orchestrator: undefined });
      /** A plain column among the ones a mission finds by title: its to do first, its Done last. */
      const full = (): KanbanPayload["columns"] => [
        { id: "todo", title: "To do", cardIds: ["c1"] },
        { id: "later", title: "Later", cardIds: ["c2"] },
        { id: "doing", title: "In progress", cardIds: [] },
        { id: "reported", title: "Reported, not merged", cardIds: [] },
        { id: "done", title: "Done", cardIds: [] },
      ];
      const order = () => boardOf("b2").columns.map((c) => c.title);
      /** A refused change wrote nothing and told nobody. */
      const untouched = (columns = full()) => {
        expect(boardOf("b2").columns).toEqual(columns);
        expect(notify).not.toHaveBeenCalled();
        expect(agentChanged).not.toHaveBeenCalled();
      };

      beforeEach(() => lay(full()));
      afterEach(() => void nodesStore.getState().update("b2", { orchestrator: undefined }));

      it("refuses renaming Reported, not merged: the mission would make a second one", async () => {
        const result = await call("batman", "update_board_column", { column: "reported", title: "Review" });
        expect(result.isError).toBe(true);
        expect(textOf(result)).toBe(
          "A running mission works this board, and that change would make it find its reported, not merged column elsewhere (it finds it by a title like Reported, not merged): nothing was changed. Change another column, or leave this one.",
        );
        untouched();
      });

      it("refuses moving another column first on a board with no handed column: it would become the to do", async () => {
        const result = await call("batman", "update_board_column", { column: "later", position: 1 });
        expect(result.isError).toBe(true);
        expect(textOf(result)).toContain("find its to do column elsewhere (it finds it as the column handed to the Fleet, else the first one)");
        untouched();
        // The same on a board whose to do column was handed to the Fleet: it is found by its id.
        nodesStore.getState().update("b2", { orchestrator: { nodeId: "chef", columnId: "todo" } });
        expect((await call("batman", "update_board_column", { column: "later", position: 1 })).isError).toBeUndefined();
        expect(order()).toEqual(["Later", "To do", "In progress", "Reported, not merged", "Done"]);
      });

      it("refuses adding a column at the end of a board with no column named Done: it would be the Done one", async () => {
        lay([{ id: "todo", title: "To do", cardIds: ["c1", "c2"] }, { id: "later", title: "Later", cardIds: [] }]);
        const result = await call("batman", "add_board_column", { title: "Extra" });
        expect(result.isError).toBe(true);
        expect(textOf(result)).toContain("find its Done column elsewhere (it finds it by a title like Done, else the last column)");
        untouched([{ id: "todo", title: "To do", cardIds: ["c1", "c2"] }, { id: "later", title: "Later", cardIds: [] }]);
        // Before the last one it is no Done column's: the same insert is free.
        expect((await call("batman", "add_board_column", { title: "Extra", position: 2 })).isError).toBeUndefined();
        expect(order()).toEqual(["To do", "Extra", "Later"]);
      });

      it("refuses renaming the column titled Done, even last: a done report and the queue look for that title", async () => {
        const result = await call("batman", "update_board_column", { column: "done", title: "Shipped" });
        expect(result.isError).toBe(true);
        expect(textOf(result)).toContain("find its Done column elsewhere (it finds it by its title, Done (a done report and the queue look for that title))");
        untouched();
      });

      it("lets the to do column be renamed to a plain title, tells the Manager, and tells it of the user's Undo", async () => {
        const result = await call("batman", "update_board_column", { column: "todo", title: "Backlog" });
        expect(result.isError).toBeUndefined();
        expect(textOf(result)).toContain('Column "To do" of Kanban renamed to "Backlog".');
        expect(textOf(result)).toContain("it was told of your change in one line");
        expect(order()[0]).toBe("Backlog");
        expect(heard()).toEqual([
          {
            who: "boss",
            line: 'batman renamed the column "To do" to "Backlog" on your board. The columns your mission works with (to do, in progress, blocked, reported, Done) are where they were: let it go on.',
          },
        ]);
        expect(lastChange().text).toEqual({ who: "batman", what: "Backlog", did: "renamed the column, was To do" });
        vi.mocked(notify).mockClear();
        expect(await lastChange().undo!()).toEqual({ done: true });
        expect(order()[0]).toBe("To do");
        expect(heard()).toEqual([{ who: "boss", line: 'The user undid batman\'s change to the column "Backlog": it is as it was before.' }]);
        // Renamed to Done, it would be the Done column's rival: refused.
        expect((await call("batman", "update_board_column", { column: "todo", title: "done" })).isError).toBe(true);
      });

      it("refuses deleting a column the mission finds, however its cards are handled", async () => {
        for (const [column, role] of [["todo", "to do"], ["doing", "in progress"], ["reported", "reported, not merged"], ["done", "Done"]] as const) {
          const result = await call("batman", "delete_board_column", { column });
          expect(result.isError, column).toBe(true);
          expect(textOf(result), column).toContain(`find its ${role} column elsewhere`);
        }
        expect((await call("batman", "delete_board_column", { column: "todo", move_cards_to: "later" })).isError).toBe(true);
        untouched();
      });

      it("deletes a plain column with its cards, tells the Manager the cards and their tasks, and keeps them for later", async () => {
        const result = await call("batman", "delete_board_column", { column: "later" });
        expect(result.isError).toBeUndefined();
        expect(textOf(result)).toContain('Column "Later" deleted from Kanban with its card.');
        expect(textOf(result)).toContain("it was told of your change in one line");
        expect(order()).toEqual(["To do", "In progress", "Reported, not merged", "Done"]);
        expect(heard()).toEqual([
          {
            who: "boss",
            line:
              'batman deleted the column "Later" from your board, and its cards with it: "Login" (task "Login task"). ' +
              "The tasks stay as they are, without those cards: let it go on, or stop their agents, finish the tasks or put them back in the queue.",
          },
        ]);
        expect(lastChange().text).toEqual({ who: "batman", what: "Later", did: "deleted the column, 1 card with it" });
        expect(cardSnapshot("c2")).toMatchObject({ fleetId: "chef", boardId: "b2", card: freshBoard().cards.c2, columnId: "later", index: 0, waiting: [{ title: "Login task", card: "c2" }] });
        vi.mocked(notify).mockClear();
        expect(await lastChange().undo!()).toEqual({ done: true });
        expect(boardOf("b2").columns).toEqual(full());
        expect(heard()).toEqual([{ who: "boss", line: 'The user undid batman\'s change to the column "Later": it is as it was before.' }]);
      });

      it("tells the Manager that the cards of a deleted column stand in another, and that an empty one was empty", async () => {
        await call("batman", "delete_board_column", { column: "later", move_cards_to: "In progress" });
        expect(heard()[0].line).toBe(
          'batman deleted the column "Later" from your board; its card now stands in In progress: "Login" (task "Login task"). The columns your mission works with (to do, in progress, blocked, reported, Done) are where they were: let it go on.',
        );
        expect(boardOf("b2").columns[1].cardIds).toEqual(["c2"]);
        // Kept all the same: a card that moved into Done may take its waiting task out of the queue.
        expect(cardSnapshot("c2")).toMatchObject({ fleetId: "chef", boardId: "b2", columnId: "later", waiting: [{ title: "Login task", card: "c2" }] });
        vi.mocked(notify).mockClear();
        lay([...full().slice(0, 1), { id: "empty", title: "Parked", cardIds: [] }, ...full().slice(1)]);
        await call("batman", "delete_board_column", { column: "empty" });
        expect(heard()[0].line).toContain('deleted the column "Parked" from your board, which was empty.');
      });

      it("tells the Manager when the cards of a deleted column went to Done: the queue will drop their waiting tasks", async () => {
        const result = await call("batman", "delete_board_column", { column: "later", move_cards_to: "Done" });
        expect(result.isError).toBeUndefined();
        expect(titles("b2", "done")).toEqual(["Login"]);
        const { line } = heard()[0];
        expect(line).toContain('; its card now stands in Done: "Login" (task "Login task").');
        expect(line).toContain("Those cards now stand in Done, so the queue drops the tasks of theirs that still wait at its next move");
        expect(cardSnapshot("c2")).toMatchObject({ card: freshBoard().cards.c2, columnId: "later", waiting: [{ title: "Login task", card: "c2" }] });
        // The card of a task an agent holds is no queue's to drop: no such sentence.
        vi.mocked(notify).mockClear();
        lay([{ id: "todo", title: "To do", cardIds: ["c2"] }, { id: "later", title: "Later", cardIds: ["c1"] }, ...full().slice(2)]);
        await call("batman", "delete_board_column", { column: "later", move_cards_to: "Done" });
        expect(heard()[0].line).toContain('its card now stands in Done: "Docs" (task "Docs task").');
        expect(heard()[0].line).not.toContain("the queue drops");
      });

      it("keeps the column handed to the Fleet through a delete: another column goes, the handed one is refused", async () => {
        lay([...full().slice(0, 2), { id: "parked", title: "Parked", cardIds: [] }, ...full().slice(2)]);
        nodesStore.getState().update("b2", { orchestrator: { nodeId: "chef", columnId: "later" } });
        // The handed column is not first: a copy that forgot it would find the first column as the to do.
        expect((await call("batman", "delete_board_column", { column: "parked" })).isError).toBeUndefined();
        expect(order()).toEqual(["To do", "Later", "In progress", "Reported, not merged", "Done"]);
        expect(boardOf("b2").orchestrator).toEqual({ nodeId: "chef", columnId: "later" });
        const handed = await call("batman", "delete_board_column", { column: "later" });
        expect(handed.isError).toBe(true);
        expect(textOf(handed)).toContain("find its to do column elsewhere");
        expect(order()).toEqual(["To do", "Later", "In progress", "Reported, not merged", "Done"]);
      });

      it("adds and moves a plain column, each told to the Manager in one line", async () => {
        expect(textOf(await call("batman", "add_board_column", { title: "Review", position: 3 }))).toContain("added to Kanban, at position 3");
        expect(heard()).toEqual([
          {
            who: "boss",
            line: 'batman added the column "Review" to your board. The columns your mission works with (to do, in progress, blocked, reported, Done) are where they were: let it go on.',
          },
        ]);
        vi.mocked(notify).mockClear();
        expect(textOf(await call("batman", "update_board_column", { column: "later", position: 4 }))).toContain("moved to position 4");
        expect(heard()[0].line).toContain('batman moved the column "Later" to position 4 on your board.');
        expect(order()).toEqual(["To do", "Review", "In progress", "Later", "Reported, not merged", "Done"]);
        // Both at once is one line, and a Fleet's change is told too.
        vi.mocked(notify).mockClear();
        await call("chef", "update_board_column", { column: "later", title: "Parked", position: 2 });
        expect(heard()).toEqual([{ who: "boss", line: expect.stringContaining('Chef renamed the column "Later" to "Parked" and moved it to position 2 on your board.') }]);
        // An add at the very end is free while a column is named Done.
        expect((await call("batman", "add_board_column", { title: "Epilogue" })).isError).toBeUndefined();
      });

      it("works a board once its mission is over with no guard and nobody to tell", async () => {
        nodesStore.getState().update("chef", { mission: mission("terminee", "b2") });
        expect((await call("batman", "update_board_column", { column: "reported", title: "Review" })).isError).toBeUndefined();
        expect((await call("batman", "delete_board_column", { column: "todo" })).isError).toBeUndefined();
        expect(notify).not.toHaveBeenCalled();
        expect(agentChanged).toHaveBeenCalledTimes(2);
      });
    });
  });
});

describe("rename_board and delete_board", () => {
  /** The change the last tool call told the user of. */
  const lastChange = () => vi.mocked(agentChanged).mock.calls[vi.mocked(agentChanged).mock.calls.length - 1][0] as AgentChange;
  const live = (id: string) => scene.some((e) => e.id === id && !e.isDeleted);
  const wires = () => scene.filter((e) => e.type === "arrow");

  // The boards' names and hand-overs are the node's own: the shared reset leaves them as a test made them.
  beforeEach(() => {
    for (const id of ["b1", "b2"]) nodesStore.getState().update(id, { title: undefined, orchestrator: undefined });
  });

  it("are listed to an agent and to a Fleet, with their arguments, and are not a Manager's", async () => {
    for (const caller of ["batman", "chef"]) {
      const list = (await answer({ callId: 1, nodeId: caller, method: "tools/list", params: {} })) as { tools: { name: string; description: string; inputSchema: { required?: string[] } }[] };
      const names = list.tools.map((t) => t.name);
      expect(names.indexOf("rename_board"), caller).toBe(names.indexOf("delete_board_column") + 1);
      expect(names.indexOf("delete_board"), caller).toBe(names.indexOf("rename_board") + 1);
      expect(list.tools.find((t) => t.name === "rename_board")!.inputSchema.required).toEqual(["board", "title"]);
      expect(list.tools.find((t) => t.name === "delete_board")!.inputSchema.required).toEqual(["board"]);
    }
    nodesStore.getState().update("chef", { mission: mission("en_cours", "b2") });
    for (const tool of ["rename_board", "delete_board"]) {
      expect(await names("boss")).not.toContain(tool);
      expect(textOf(await call("boss", tool, { board: "b1", title: "x" }))).toContain("not the Manager's");
    }
    expect(boardOf("b1").title).toBeUndefined();
    expect(live("b1")).toBe(true);
  });

  describe("rename_board", () => {
    it("renames any board of the caller's canvas, wired or not, by its id or its name, one line clipped, and tells the user once", async () => {
      const result = await call("batman", "rename_board", { board: "b1", title: `  Sprint\n${"x".repeat(100)} ` });
      expect(result.isError).toBeUndefined();
      const named = boardOf("b1").title!;
      expect(named).toHaveLength(80);
      expect(named.startsWith("Sprint xxx")).toBe(true);
      expect(textOf(result)).toBe(`Board "Kanban" renamed to "${named}". The user can undo it.`);
      expect(boardOf("b2").title).toBeUndefined();
      expect(agentChanged).toHaveBeenCalledTimes(1);
      expect(lastChange()).toMatchObject({ agentId: "batman", workspaceId: "w1", nodeId: "b1", text: { who: "batman", what: named, did: "renamed the board, was Kanban" } });
      // By its name: the board with that name alone on the canvas.
      expect((await call("batman", "rename_board", { board: named, title: "Release" })).isError).toBeUndefined();
      expect(boardOf("b1").title).toBe("Release");
      expect(lastChange().text).toEqual({ who: "batman", what: "Release", did: `renamed the board, was ${named}` });
      // A Fleet reaches the same boards.
      expect((await call("chef", "rename_board", { board: "Release", title: "Done list" })).isError).toBeUndefined();
      expect(boardOf("b1").title).toBe("Done list");
    });

    it("renames a board a running mission works too: no lookup of the mission goes by its name", async () => {
      wire("chef", "b2");
      nodesStore.getState().update("chef", { mission: mission("en_cours", "b2") });
      expect((await call("batman", "rename_board", { board: "b2", title: "Mission board" })).isError).toBeUndefined();
      expect(boardOf("b2").title).toBe("Mission board");
      expect(notify).not.toHaveBeenCalled();
    });

    it("takes the name back with the Undo while the board holds the agent's, and says so when it was renamed again", async () => {
      await call("batman", "rename_board", { board: "b1", title: "Sprint" });
      expect(await lastChange().undo!()).toEqual({ done: true });
      expect(boardOf("b1").title).toBeUndefined();
      await call("batman", "rename_board", { board: "b1", title: "Sprint" });
      const undo = lastChange().undo!;
      nodesStore.getState().update("b1", { title: "The user's own" });
      expect(await undo()).toEqual({ done: false, why: "Renamed again since" });
      expect(boardOf("b1").title).toBe("The user's own");
      nodesStore.getState().update("b1", { title: undefined });
    });

    it("refuses what it cannot do before it writes: no board, a name that is none, an empty or an unchanged title, a node that is no board", async () => {
      const refusal = async (args: Record<string, unknown>) => {
        const result = await call("batman", "rename_board", args);
        expect(result.isError, JSON.stringify(args)).toBe(true);
        return textOf(result);
      };
      expect(await refusal({ title: "x" })).toContain("Give the board (board)");
      expect(await refusal({ board: "b1", title: " \n " })).toBe("Give the board its name (title).");
      expect(await refusal({ board: "b1" })).toBe("Give the board its name (title).");
      expect(await refusal({ board: "b1", title: "Kanban" })).toBe('The board is already named "Kanban": nothing was changed.');
      expect(await refusal({ board: "nowhere", title: "x" })).toContain('"nowhere" is not on your canvas');
      expect(await refusal({ board: "chef", title: "x" })).toBe('"chef" is not a Kanban board: this tool works on boards (list_nodes lists them).');
      expect(await refusal({ board: "Kanban", title: "x" })).toBe("More than one board is named \"Kanban\": give its id instead (b1, b2).");
      expect(await refusal({ board: "b1", title: 4 })).toBe("title is text: give it as a string.");
      expect(boardOf("b1").title).toBeUndefined();
      expect(agentChanged).not.toHaveBeenCalled();
    });

    it("keeps out of another tab's or project's boards", async () => {
      await nodesStore.getState().create("far", { workspaceId: "w2", kind: "kanban", payload: { ...freshBoard(), title: "Far" } });
      const result = await call("batman", "rename_board", { board: "far", title: "Mine now" });
      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain('"far" is not on your canvas');
      expect((await call("batman", "rename_board", { board: "Far", title: "Mine now" })).isError).toBe(true);
      expect(boardOf("far").title).toBe("Far");
    });

    it("says when the caller's canvas is not loaded or the caller is gone", async () => {
      canvasStore.setState({ api: null });
      try {
        expect(textOf(await call("batman", "rename_board", { board: "b1", title: "x" }))).toBe("Your workspace's canvas is not loaded: open it in dummyPlane, then try again.");
      } finally {
        canvasStore.setState({ api: sceneApi as never });
      }
      scene = scene.map((e) => (e.id === "batman" ? { ...e, isDeleted: true } : e));
      expect(textOf(await call("batman", "rename_board", { board: "b1", title: "x" }))).toBe("You are no longer on the canvas: nothing to reach.");
    });
  });

  describe("delete_board", () => {
    it("takes a board off the canvas with its wires, wired to the caller or not, tells the user once, and the Undo puts it all back", async () => {
      wire("batman", "b1");
      expect(boardLinksOf(scene, "batman")).toEqual(["b1"]);
      const result = await call("batman", "delete_board", { board: "b1" });
      expect(result.isError).toBeUndefined();
      expect(textOf(result)).toBe('Board "Kanban" deleted with its 2 cards. The user can put it back with Undo.');
      expect(live("b1")).toBe(false);
      expect(wires().every((w) => w.isDeleted)).toBe(true);
      expect(boardLinksOf(scene, "batman")).toEqual([]);
      expect(nodesStore.getState().isClosed("b1")).toBe(true);
      expect(agentChanged).toHaveBeenCalledTimes(1);
      expect(lastChange()).toMatchObject({ agentId: "batman", workspaceId: "w1", nodeId: "b1", text: { who: "batman", what: "Kanban", did: "deleted the board, 2 cards with it" } });
      // Undo: the node, its wire and its row are back, the cards as they were.
      expect(await lastChange().undo!()).toEqual({ done: true });
      expect(live("b1")).toBe(true);
      expect(wires().filter((w) => !w.isDeleted)).toHaveLength(1);
      expect(boardLinksOf(scene, "batman")).toEqual(["b1"]);
      expect(nodesStore.getState().isClosed("b1")).toBe(false);
      expect(titles("b1", "todo")).toEqual(["Docs", "Login"]);
      // Nothing to put back twice.
      expect(await lastChange().undo!()).toEqual({ done: true });
    });

    it("deletes a board by its name, no wire needed, a named one with its name, an empty one with no count", async () => {
      nodesStore.getState().update("b2", { title: "Sprint", columns: [{ id: "todo", title: "To do", cardIds: [] }], cards: {} });
      const result = await call("chef", "delete_board", { board: "Sprint" });
      expect(textOf(result)).toBe('Board "Sprint" deleted. The user can put it back with Undo.');
      expect(live("b2")).toBe(false);
      expect(lastChange().text).toEqual({ who: "Chef", what: "Sprint", did: "deleted the board" });
      expect(live("b1")).toBe(true);
      nodesStore.getState().update("b2", { title: undefined });
    });

    it("refuses a board a running mission works, and leaves everything as it was; once the mission is over, it goes", async () => {
      wire("chef", "b2");
      nodesStore.getState().update("chef", { mission: running("en_cours") });
      const result = await call("batman", "delete_board", { board: "b2" });
      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain('Chef runs a mission on the board "Kanban"');
      expect(textOf(await call("chef", "delete_board", { board: "b2" }))).toContain("cannot be deleted while the mission runs");
      expect(live("b2")).toBe(true);
      expect(wires().every((w) => !w.isDeleted)).toBe(true);
      expect(agentChanged).not.toHaveBeenCalled();
      nodesStore.getState().update("chef", { mission: running("terminee") });
      expect((await call("batman", "delete_board", { board: "b2" })).isError).toBeUndefined();
      expect(live("b2")).toBe(false);
    });

    it("refuses a board out of reach, a node that is no board, and none named; deleting nothing", async () => {
      await nodesStore.getState().create("far", { workspaceId: "w2", kind: "kanban", payload: freshBoard() });
      for (const [board, text] of [["far", "is not on your canvas"], ["nowhere", "is not on your canvas"], ["batman", "is not a Kanban board"], ["Kanban", "More than one board"], [undefined, "Give the board (board)"]] as const) {
        const result = await call("batman", "delete_board", { board });
        expect(result.isError, String(board)).toBe(true);
        expect(textOf(result), String(board)).toContain(text);
      }
      expect(scene.every((e) => !e.isDeleted)).toBe(true);
      expect(nodesStore.getState().isClosed("far")).toBe(false);
      expect(agentChanged).not.toHaveBeenCalled();
    });

    it("says why the Undo cannot put it back when the canvas is gone, and the board is no longer there to call about", async () => {
      await call("batman", "delete_board", { board: "b1" });
      const undo = lastChange().undo!;
      canvasStore.setState({ api: null });
      try {
        expect(await undo()).toEqual({ done: false, why: "The canvas is not loaded" });
      } finally {
        canvasStore.setState({ api: sceneApi as never });
      }
      expect(live("b1")).toBe(false);
      expect(textOf(await call("batman", "delete_board", { board: "b1" }))).toContain('"b1" is not on your canvas');
    });

    it("makes a board it deleted free to open again: its caller has none wired any more", async () => {
      wire("batman", "b1");
      expect(textOf(await call("batman", "open_board", { title: "Next" }))).toContain("No new board");
      await call("batman", "delete_board", { board: "b1" });
      expect((await call("batman", "open_board", { title: "Next" })).isError).toBeUndefined();
    });
  });

  /** The mission as the earlier describes build it, in the state asked. */
  function running(state: Mission["state"]): Mission {
    return mission(state, "b2");
  }
});

describe("open_board", () => {
  type Opened = { board: string; title: string; editable: boolean; columns: { id: string; title: string; cards: { id: string; title: string }[] }[] };
  /** The answer's JSON, after its first line. */
  const opened = (result: Result): Opened => {
    const text = textOf(result);
    return JSON.parse(text.slice(text.indexOf("\n") + 1)) as Opened;
  };
  const kanbans = () => Object.values(nodesStore.getState().nodes).filter((record) => record.kind === "kanban").length;
  const live = (id: string) => scene.find((e) => e.id === id && !e.isDeleted);
  const overlap = (a: ExcalidrawElement, b: ExcalidrawElement) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

  it("opens it out from under the occupied lane: it arrives without moving the view", async () => {
    // A 1440x900 view at the scene's origin, the Agents panel in the lane: right of Batman (752) runs under it (1022).
    canvasStore.setState({ view: { ...EMPTY_VIEW, width: 1440, height: 900, zoom: 1 } });
    laneStore.setState({ occupants: ["agents"] });
    try {
      const lane = laneCover(canvasStore.getState().view, true)!;
      const view = opened(await call("batman", "open_board", { title: "Issues" }));
      const placed = live(view.board)!;
      expect(placed.x + placed.width).toBeLessThanOrEqual(lane.x);
      for (const other of nodes) expect(overlap(placed, live(other.id)!), other.id).toBe(false);
      expect(boardLinksOf(scene, "batman")).toEqual([view.board]);
    } finally {
      laneStore.setState({ occupants: [] });
      canvasStore.setState({ view: EMPTY_VIEW });
    }
  });

  it("opens a board beside the agent, with its cards in the first column, wired to it and editable at once", async () => {
    const result = await call("batman", "open_board", {
      title: "  Issues\nto fix ",
      cards: [{ title: "#12 Login", notes: " OAuth ", priority: "high" }, { title: "#13 Docs" }],
    });
    expect(result.isError).toBeUndefined();
    const view = opened(result);
    expect(textOf(result).startsWith(`Board "Issues to fix" opened beside you (id ${view.board}) and wired to you`)).toBe(true);
    expect(view).toMatchObject({ title: "Issues to fix", editable: true });
    // The app's default columns, the cards in the first, in order.
    expect(view.columns.map((c) => c.title)).toEqual(["To do", "In progress", "Done"]);
    expect(view.columns[0].cards.map((c) => c.title)).toEqual(["#12 Login", "#13 Docs"]);
    // A Kanban node like the user's, named, its cards as the board's own menu makes them; no fleet's column.
    const board = boardOf(view.board);
    expect(nodesStore.getState().nodes[view.board]).toMatchObject({ workspaceId: "w1", kind: "kanban" });
    expect(board.title).toBe("Issues to fix");
    expect(board.columns.map((c) => c.id)).toEqual(view.columns.map((c) => c.id));
    const [login, docs] = view.columns[0].cards.map((c) => c.id);
    expect(board.cards[login]).toEqual({ id: login, title: "#12 Login", notes: "OAuth", priority: "high" });
    expect(board.cards[docs]).toEqual({ id: docs, title: "#13 Docs", notes: "", priority: "none" });
    expect(board.orchestrator).toBeUndefined();
    // On the canvas, clear of every other node, and wired to the agent as "+ Link" wires one.
    const placed = live(view.board)!;
    expect(placed).toBeDefined();
    for (const other of nodes) expect(overlap(placed, live(other.id)!), other.id).toBe(false);
    expect(boardLinksOf(scene, "batman")).toEqual([view.board]);
    expect(boardLinksOf(scene, "cyborg")).toEqual([]);

    // The board tools take it at once, no wire drawn by hand.
    expect(JSON.parse(textOf(await call("batman", "linked_boards"))).boards).toMatchObject([{ board: view.board, title: "Issues to fix", editable: true }]);
    expect(textOf(await call("batman", "add_board_card", { title: "#14 Tests" }))).toContain('"#14 Tests" added to To do');
    expect(textOf(await call("batman", "move_board_card", { card: "#12 Login", column: "In progress" }))).toBe(`"#12 Login" moved to In progress. ${HELD}`);
    expect(textOf(await call("batman", "move_board_card", { card: docs, column: "Done" }))).toBe('"#13 Docs" moved to Done.');
    expect(titles(view.board, view.columns[0].id)).toEqual(["#14 Tests"]);
    expect(titles(view.board, view.columns[1].id)).toEqual(["#12 Login"]);
    expect(titles(view.board, view.columns[2].id)).toEqual(["#13 Docs"]);
    // Nobody else's.
    expect(textOf(await call("cyborg", "linked_boards"))).toContain("No Kanban board is wired to you");
  });

  it("opens it in the caller's group, a member of its frame, which grows to hold it; attached to the caller, it goes where it goes", async () => {
    const batman = nodes.find((e) => e.id === "batman")!;
    const frame = createGroupFrame(frameAround([batman]), "Batman's sub-agents", { role: "general", pantheon: "norse" });
    scene = [...nodes.map((e) => (e.id === "batman" ? { ...e, frameId: frame.id } : e)), frame];
    const view = opened(await call("batman", "open_board", { title: "Issues" }));
    const placed = live(view.board)!;
    const grown = live(frame.id)!;
    expect(placed.frameId).toBe(frame.id);
    expect(placed.x >= grown.x && placed.y >= grown.y && placed.x + placed.width <= grown.x + grown.width && placed.y + placed.height <= grown.y + grown.height).toBe(true);
    expect(placed.customData?.attachedTo).toBe("batman");
    for (const other of nodes) expect(overlap(placed, live(other.id)!), other.id).toBe(false);
    expect(boardLinksOf(scene, "batman")).toEqual([view.board]);
  });

  it("takes the columns named, in order, cards as bare titles, and lists sent as JSON text", async () => {
    const view = opened(await call("batman", "open_board", { title: "Release", columns: ["Backlog", " Doing ", "", "Shipped"], cards: ["Tag", "Notes"] }));
    expect(view.columns.map((c) => c.title)).toEqual(["Backlog", "Doing", "Shipped"]);
    expect(view.columns[0].cards.map((c) => c.title)).toEqual(["Tag", "Notes"]);
    // A second board waits until the first is gone: open_board is refused while one is wired.
    expect((await call("batman", "open_board", { title: "Later" })).isError).toBe(true);
    expect((await call("batman", "delete_board", { board: view.board })).isError).toBeUndefined();
    const again = opened(await call("batman", "open_board", { title: "Later", columns: '["A", "B"]', cards: '[{"title": "x"}]' }));
    expect(again.columns.map((c) => c.title)).toEqual(["A", "B"]);
    expect(again.columns[0].cards.map((c) => c.title)).toEqual(["x"]);
    expect(boardLinksOf(scene, "batman")).toEqual([again.board]);
  });

  it("refuses a board it cannot make whole, and makes nothing", async () => {
    const before = kanbans();
    const refusal = async (args: Record<string, unknown>) => {
      const result = await call("batman", "open_board", args);
      expect(result.isError, JSON.stringify(args)).toBe(true);
      return textOf(result);
    };
    expect(await refusal({ title: "  " })).toBe("Give the board its name (title).");
    expect(await refusal({})).toBe("Give the board its name (title).");
    expect(await refusal({ title: "B", columns: ["To do", "to do"] })).toBe('Column "to do" is named twice: give each column a title of its own.');
    expect(await refusal({ title: "B", columns: "To do, Done" })).toBe("columns is a list of the columns' titles, in order.");
    expect(await refusal({ title: "B", columns: ["A", 3] })).toBe("columns is a list of the columns' titles, in order.");
    expect(await refusal({ title: "B", cards: { title: "x" } })).toContain("cards is a list of cards");
    expect(await refusal({ title: "B", cards: ["ok", { notes: "no title" }] })).toBe("Card 2 has no title: give each card its title.");
    expect(await refusal({ title: "B", cards: [{ title: "x", priority: "urgent" }] })).toBe('Card 1: priority "urgent" is unknown: none, low, medium or high.');
    expect(kanbans()).toBe(before);
    expect(scene).toBe(nodes);
  });

  it("serves a Fleet too: a board of its own, apart from its mission's", async () => {
    nodesStore.getState().update("chef", { mission: mission("en_cours", "b2") });
    const view = opened(await call("chef", "open_board", { title: "Follow-ups" }));
    expect(boardLinksOf(scene, "chef")).toEqual([view.board]);
    expect(boardOf(view.board).orchestrator).toBeUndefined();
    expect(JSON.parse(textOf(await call("chef", "linked_boards"))).boards).toMatchObject([{ board: view.board, editable: true }]);
    expect(textOf(await call("chef", "add_board_card", { title: "Ask about the API" }))).toContain("added to To do");
  });

  it("is not a Manager's: its board is the mission's", async () => {
    const before = kanbans();
    nodesStore.getState().update("chef", { mission: mission("en_cours", "b2") });
    const result = await call("boss", "open_board", { title: "Mine" });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("not the Manager's");
    expect(kanbans()).toBe(before);
  });

  it("says when the caller's canvas is not loaded, and makes nothing", async () => {
    const before = kanbans();
    canvasStore.setState({ api: null });
    try {
      const result = await call("batman", "open_board", { title: "Issues" });
      expect(result.isError).toBe(true);
      expect(textOf(result)).toBe("Your workspace's canvas is not loaded: open it in dummyPlane, then try again.");
    } finally {
      canvasStore.setState({ api: sceneApi as never });
    }
    expect(kanbans()).toBe(before);
  });

  it("opens in the caller's workspace when it is not the one on screen, in its stored scene", async () => {
    await nodesStore.getState().create("robin", { workspaceId: "w2", kind: "terminal", payload: { title: "", name: "Robin", agent: "claude", cwd: "C:/code/robin", shell: "default", command: "" } });
    rememberScene("w2", [element("terminal", "robin", 0)], {} as never, {}, []);
    try {
      const view = opened(await call("robin", "open_board", { title: "Elsewhere" }));
      expect(nodesStore.getState().nodes[view.board]?.workspaceId).toBe("w2");
      expect(boardLinksOf(cachedElements("w2")!, "robin")).toEqual([view.board]);
      // Alone on its canvas, the board stands right beside the terminal, tops level.
      const stored = cachedElements("w2")!;
      const robin = stored.find((e) => e.id === "robin")!;
      expect(stored.find((e) => e.id === view.board)).toMatchObject({ x: robin.x + robin.width + NODE_GAP, y: robin.y });
      // The canvas on screen is left alone.
      expect(scene).toBe(nodes);
      expect(JSON.parse(textOf(await call("robin", "linked_boards"))).boards).toMatchObject([{ board: view.board, editable: true }]);
    } finally {
      forgetScene("w2");
    }
  });
});

describe("open_board while a board is wired", () => {
  beforeEach(() => {
    for (const id of ["b1", "b2"]) nodesStore.getState().update(id, { title: undefined, orchestrator: undefined });
  });
  const kanbans = () => Object.values(nodesStore.getState().nodes).filter((record) => record.kind === "kanban").length;

  it("is refused with one board wired to the agent: the answer names its id and title and points to add_board_card, and nothing is made", async () => {
    wire("batman", "b1");
    nodesStore.getState().update("b1", { title: "Sprint" });
    const before = kanbans();
    const sceneBefore = scene;
    const result = await call("batman", "open_board", { title: "Another", cards: ["x"] });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('"Sprint" (b1) is already wired to you');
    expect(textOf(result)).toContain("add_board_card");
    expect(textOf(result)).not.toContain("add_tasks");
    expect(kanbans()).toBe(before);
    expect(scene).toBe(sceneBefore);
    expect(agentChanged).not.toHaveBeenCalled();
    // The same for a draft that would be refused anyway: the wired board is told first.
    expect(textOf(await call("batman", "open_board", { title: " " }))).toContain("No new board");
    nodesStore.getState().update("b1", { title: undefined });
  });

  it("names every board wired when several are", async () => {
    wire("batman", "b1");
    wire("batman", "b2");
    expect(textOf(await call("batman", "open_board", { title: "Another" }))).toContain('"Kanban" (b1), "Kanban" (b2) are already wired to you');
  });

  it("is refused to a Fleet with its mission's board wired, and points to add_tasks too", async () => {
    wire("chef", "b2");
    nodesStore.getState().update("chef", { mission: mission("en_cours", "b2") });
    const before = kanbans();
    const result = await call("chef", "open_board", { title: "Follow-ups" });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('"Kanban" (b2) is already handed or wired to this Fleet');
    expect(textOf(result)).toContain("add_board_card");
    expect(textOf(result)).toContain("add_tasks");
    expect(kanbans()).toBe(before);
  });

  it("is refused to a Fleet a board is handed to, wired or not; a board handed and since deleted from the canvas is none", async () => {
    nodesStore.getState().update("b1", { orchestrator: { nodeId: "chef", columnId: "todo" } });
    try {
      const refused = await call("chef", "open_board", { title: "Follow-ups" });
      expect(refused.isError).toBe(true);
      expect(textOf(refused)).toContain('"Kanban" (b1) is already handed or wired to this Fleet');
      // Handed only: no mission works it, so no add_tasks.
      expect(textOf(refused)).not.toContain("add_tasks");
      // A plain agent is not told of a board handed to a Fleet: it is not its own.
      expect((await call("batman", "open_board", { title: "Mine" })).isError).toBeUndefined();
      scene = scene.map((e) => (e.id === "b1" ? { ...e, isDeleted: true } : e));
      const view = JSON.parse(textOf(await call("chef", "open_board", { title: "Follow-ups" })).split("\n").slice(1).join("\n")) as { board: string };
      expect(boardLinksOf(scene, "chef")).toEqual([view.board]);
    } finally {
      nodesStore.getState().update("b1", { orchestrator: undefined });
    }
  });

  it("is allowed again after delete_board, the Undo of an open_board takes the board it opened away while it is as made, and tells the user", async () => {
    const first = JSON.parse(textOf(await call("batman", "open_board", { title: "Issues", cards: ["a"] })).split("\n").slice(1).join("\n")) as { board: string };
    const change = vi.mocked(agentChanged).mock.calls[vi.mocked(agentChanged).mock.calls.length - 1][0] as AgentChange;
    expect(change).toMatchObject({ agentId: "batman", workspaceId: "w1", nodeId: first.board, text: { who: "batman", what: "Issues", did: "opened the board" } });
    expect((await call("batman", "open_board", { title: "Second" })).isError).toBe(true);
    // As made: the Undo takes it, with its wire.
    expect(await change.undo!()).toEqual({ done: true });
    expect(scene.some((e) => e.id === first.board && !e.isDeleted)).toBe(false);
    expect(boardLinksOf(scene, "batman")).toEqual([]);
    expect((await call("batman", "open_board", { title: "Second" })).isError).toBeUndefined();
  });

  it("keeps an opened board the user or the agent worked on since, and says so", async () => {
    const view = JSON.parse(textOf(await call("batman", "open_board", { title: "Issues" })).split("\n").slice(1).join("\n")) as { board: string };
    const change = vi.mocked(agentChanged).mock.calls[vi.mocked(agentChanged).mock.calls.length - 1][0] as AgentChange;
    await call("batman", "add_board_card", { title: "Work" });
    expect(await change.undo!()).toEqual({ done: false, why: "Changed since" });
    expect(scene.some((e) => e.id === view.board && !e.isDeleted)).toBe(true);
  });
});
