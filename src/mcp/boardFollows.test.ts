// @vitest-environment happy-dom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { mockIPC } from "@tauri-apps/api/mocks";
import { agentChanged } from "@/agents/agentChanges";
import { wakeable, wakeFinished, wakingUp } from "@/agents/finishedStop";
import { releaseWake, unmarkReported } from "@/agents/spawnFamily";
import { boardLinksOf, withAgentLink, withBoardLink, withWire } from "@/agents/wires";
import { canvasStore } from "@/canvas/canvasStore";
import { createNodeElement } from "@/canvas/nodeElement";
import { moveCard } from "@/kanban/board";
import { notify } from "@/mission/events";
import type { CarriedCard, KanbanPayload, TerminalPayload, TerminalReportStatus } from "@/nodes/types";
import { nodesStore, terminalOf } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspacesStore } from "@/store/workspaces";
import { answer } from "./router";

/**
 * The board follows the work with nobody remembering it: the cases of 17 Dec 2026, where cards stood in the wrong column
 * for 2 to 94 minutes, played through the tools as the agents called them. `@/kanban/carriedCards` holds the rules.
 */

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" }, newElementWith: (e: object, fields: object) => ({ ...e, ...fields }) }));
vi.mock("@/nodes/terminal/registry", () => ({ terminalText: vi.fn(() => ""), isLiveInRust: vi.fn(() => false), stopTerminal: vi.fn() }));
vi.mock("@/mission/events", () => ({ notify: vi.fn(), sendCommand: vi.fn(), pendingEvents: () => [] }));
vi.mock("@/agents/agentChanges", () => ({ agentChanged: vi.fn() }));
vi.mock("@/agents/finishedStop", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/agents/finishedStop")>()), wakeFinished: vi.fn(), wakingUp: vi.fn(), wakeable: vi.fn(() => false), onceAwake: (_: string, then: () => void) => (then(), true) }));
// The card and the canvas of a terminal that reported are not under test: its report stands, as `onAgentReported` leaves it.
vi.mock("@/nodes/terminal/minimize", async () => {
  const { nodesStore: store } = await import("@/store/nodes");
  const words: Record<string, TerminalReportStatus> = { termine: "done", bloque: "blocked", echec: "failed" };
  return { onAgentReported: (id: string, status: string, summary: string) => store.getState().update(id, { lastReport: { status: words[status], summary } }), onNewWork: vi.fn() };
});

const call = (nodeId: string, name: string, args: Record<string, unknown> = {}) =>
  answer({ callId: 1, nodeId, method: "tools/call", params: { name, arguments: args } }) as Promise<{ content: { text: string }[]; isError?: boolean }>;
const textOf = (result: { content: { text: string }[] }) => result.content[0].text;

const at = (kind: "terminal" | "kanban" | "fleet", id: string, x: number) => ({ ...createNodeElement(kind, { x, y: 0 }), id }) as unknown as ExcalidrawElement;
let scene: readonly ExcalidrawElement[] = [];
const updateScene = vi.fn((update: { elements: readonly ExcalidrawElement[] }) => void (scene = update.elements));

const terminal = (id: string, name: string, extra: Partial<TerminalPayload> = {}) =>
  nodesStore.getState().create(id, { workspaceId: "w1", kind: "terminal", payload: { title: "", name, agent: "claude", cwd: "C:/code", shell: "default", command: "", ...extra } });

const COLUMNS = ["To do", "In progress", "Blocked", "Done"];
const makeBoard = (titles: string[] = COLUMNS): KanbanPayload => ({
  columns: titles.map((title) => ({ id: title, title, cardIds: title === "To do" ? ["c1", "c2", "c3"] : [] })),
  cards: Object.fromEntries(["Login", "Logout", "Docs"].map((title, i) => [`c${i + 1}`, { id: `c${i + 1}`, title, notes: "", priority: "none" as const }])),
});

const board = (): KanbanPayload => (nodesStore.getState().nodes.b1 as { payload: KanbanPayload }).payload;
const columnOf = (card: string) => board().columns.find((c) => c.cardIds.includes(card))?.title;
const carried = (id: string): CarriedCard[] | undefined => terminalOf(nodesStore.getState().nodes[id])?.forCards;
const lines = (to: string) => vi.mocked(notify).mock.calls.filter(([id]) => id === to).map(([, line]) => line);
const changes = () => vi.mocked(agentChanged).mock.calls.map(([change]) => change);
const report = (id: string, status: "done" | "blocked" | "failed", summary = "All of it, committed.") => call(id, "report", { status, summary });
/** The message typed into the agent: its report is no longer where it stands (`onNewWork`), it works again. */
const works = (id: string) => {
  nodesStore.getState().update(id, { lastReport: undefined });
  unmarkReported(id);
  releaseWake(id);
};
const userMoves = (card: string, column: string) => nodesStore.getState().update("b1", moveCard(board(), card, column));

beforeAll(() => {
  mockIPC(() => undefined);
  workspacesStore.setState({ activeId: "w1" });
  canvasStore.setState({ api: { getSceneElements: () => scene.filter((e) => !e.isDeleted), getSceneElementsIncludingDeleted: () => scene, updateScene } as never });
});
beforeEach(async () => {
  vi.clearAllMocks();
  vi.mocked(wakeable).mockReturnValue(false);
  nodesStore.setState({ nodes: {} });
  // Batman leads: the board is wired to him, Robin and Cyborg are his sub-agents, Aquaman a top agent linked to him.
  await terminal("batman", "Batman");
  await terminal("robin", "Robin", { spawnedBy: "batman" });
  await terminal("cyborg", "Cyborg", { spawnedBy: "batman" });
  await terminal("aquaman", "Aquaman");
  await nodesStore.getState().create("b1", { workspaceId: "w1", kind: "kanban", payload: makeBoard() });
  const nodes = [at("terminal", "batman", 0), at("terminal", "robin", 1200), at("terminal", "cyborg", 2400), at("terminal", "aquaman", 3600), at("kanban", "b1", 4800)];
  scene = withBoardLink(withAgentLink(withWire(withWire(nodes, "batman", "robin"), "batman", "cyborg"), "batman", "aquaman"), "batman", "b1");
  for (const id of ["batman", "robin", "cyborg", "aquaman"]) {
    terminalStatusStore.getState().set(id, { state: "running" });
    unmarkReported(id);
  }
});
afterEach(() => {
  for (const id of ["robin", "cyborg", "aquaman"]) releaseWake(id);
});

describe("work handed to an agent already running (message_agent's card)", () => {
  it("puts the card in progress with the agent's name on it, wires it to the board, and tells the agent which card it is", async () => {
    const sent = textOf(await call("batman", "message_agent", { agent: "Robin", text: "Build the login.", card: "Login" }));
    expect(sent).toContain('It carries the card "Login", now in In progress with its name on it');
    expect(columnOf("c1")).toBe("In progress");
    expect(board().cards.c1.agent).toBe("Robin");
    expect(carried("robin")).toEqual([{ board: "b1", card: "c1" }]);
    expect(boardLinksOf(scene, "robin")).toEqual(["b1"]);
    // A wire a message draws is no undo step of the user's.
    expect(updateScene.mock.calls.every(([update]) => (update as { captureUpdate?: string }).captureUpdate === "never")).toBe(true);
    expect(lines("robin")[0]).toContain('Build the login. (This work is the card "Login" of a board wired to you: your report moves it.)');
    expect(changes()).toHaveLength(1);
    expect(changes()[0]).toMatchObject({ agentId: "batman", text: { who: "Batman", what: "Login", did: "gave it to Robin, in In progress" } });
  });

  it("adds to the cards it carries: one report moves them all to Done, names them to both, each with its own Undo", async () => {
    await call("batman", "message_agent", { agent: "Robin", text: "Build the login.", card: "c1" });
    await call("batman", "message_agent", { agent: "Robin", text: "Next, the logout.", card: "c2" });
    vi.mocked(agentChanged).mockClear();
    const said = textOf(await report("robin", "done"));
    expect([columnOf("c1"), columnOf("c2"), columnOf("c3")]).toEqual(["Done", "Done", "To do"]);
    expect(said).toContain('Its cards "Login" and "Logout" now stand in Done. If one of them is not finished, move it back to In progress');
    expect(lines("batman").slice(-1)[0]).toContain('its cards "Login" and "Logout" now stand in Done.');
    expect(changes()).toHaveLength(2);
    expect(await changes()[0].undo!()).toEqual({ done: true });
    expect([columnOf("c1"), columnOf("c2")]).toEqual(["In progress", "Done"]);
  });

  it("is refused, nothing sent, for a card another agent at work carries, one unknown, and a plain word for a Manager", async () => {
    await call("batman", "message_agent", { agent: "Robin", text: "Build the login.", card: "c1" });
    vi.mocked(notify).mockClear();
    const held = await call("batman", "message_agent", { agent: "Cyborg", text: "Build the login.", card: "c1" });
    expect(held.isError).toBe(true);
    expect(textOf(held)).toContain('The card "Login" is held by Robin');
    expect((await call("batman", "message_agent", { agent: "Cyborg", text: "x", card: "Signup" })).isError).toBe(true);
    expect(notify).not.toHaveBeenCalled();
    expect(board().cards.c1.agent).toBe("Robin");
  });

  it("goes to another agent once the first is done with it: the first carries it no more", async () => {
    await call("batman", "message_agent", { agent: "Robin", text: "Build the login.", card: "c1" });
    await report("robin", "done");
    await call("batman", "message_agent", { agent: "Cyborg", text: "Review the login.", card: "c1" });
    expect([columnOf("c1"), board().cards.c1.agent]).toEqual(["In progress", "Cyborg"]);
    expect(carried("robin")).toBeUndefined();
    expect(carried("cyborg")).toEqual([{ board: "b1", card: "c1" }]);
  });

  it("is taken back when the asleep agent never starts", async () => {
    vi.mocked(wakeable).mockReturnValue(true);
    vi.mocked(wakingUp).mockReturnValue(undefined);
    let end = (_ready: boolean): void => undefined;
    vi.mocked(wakeFinished).mockReturnValue(new Promise((resolve) => (end = resolve)));
    terminalStatusStore.getState().set("robin", { state: "stopped" });
    await call("batman", "message_agent", { agent: "Robin", text: "Build the login.", card: "c1" });
    expect(columnOf("c1")).toBe("In progress");
    end(false);
    await vi.waitFor(() => expect(columnOf("c1")).toBe("To do"));
    expect(board().cards.c1.agent).toBeUndefined();
    expect(carried("robin")).toBeUndefined();
  });

  it("follows the report of an agent nobody opened too, which otherwise reports to no one", async () => {
    expect(textOf(await report("aquaman", "done"))).not.toContain("card");
    works("aquaman");
    await call("batman", "message_agent", { agent: "Aquaman", text: "Write the docs.", card: "Docs" });
    expect(textOf(await report("aquaman", "done"))).toContain('Its card "Docs" now stands in Done.');
    expect(columnOf("c3")).toBe("Done");
  });
});

describe("new work to an agent that reported, with no card named", () => {
  const reported = async (status: "done" | "blocked", cards = ["c1"]) => {
    for (const card of cards) await call("batman", "message_agent", { agent: "Robin", text: "Go.", card });
    await report("robin", status);
    vi.mocked(agentChanged).mockClear();
  };

  it("brings the card its report moved back in progress, and its next report moves it again (33 min in Done while it worked)", async () => {
    await reported("done");
    const sent = textOf(await call("batman", "message_agent", { agent: "Robin", text: "One follow-up.", title: "Login: the gap" }));
    expect(sent).toContain('Its card "Login" is back in In progress');
    expect(columnOf("c1")).toBe("In progress");
    expect(changes()).toHaveLength(1);
    expect(changes()[0].text).toEqual({ who: "Batman", what: "Login", did: "gave Robin more work on it, in In progress" });
    works("robin");
    await report("robin", "done");
    expect(columnOf("c1")).toBe("Done");
  });

  it("leaves it in Done for a word of thanks, and says how to bring it back", async () => {
    await reported("done");
    expect(textOf(await call("batman", "message_agent", { agent: "Robin", text: "Thanks, landed." }))).toContain('Its card "Login" stays in Done: for new work on it, pass card.');
    expect(columnOf("c1")).toBe("Done");
    expect(changes()).toHaveLength(0);
  });

  it("leaves it in Done for new work that its caller says is no card's", async () => {
    await reported("done");
    expect(textOf(await call("batman", "message_agent", { agent: "Robin", text: "Something else.", title: "Cleanup", card: "" }))).not.toContain("Login");
    expect(columnOf("c1")).toBe("Done");
  });

  it("asks which card when the report moved several, and brings back the one named, alone", async () => {
    await reported("done", ["c1", "c2"]);
    expect(textOf(await call("batman", "message_agent", { agent: "Robin", text: "One follow-up.", title: "The gap" }))).toContain('It reported on "Login" and "Logout", which stay in Done. Move the one this work is for to In progress');
    expect([columnOf("c1"), columnOf("c2")]).toEqual(["Done", "Done"]);
    expect(textOf(await call("batman", "move_board_card", { card: "c1", column: "In progress" }))).toContain('Robin carries "Login" now');
    expect([columnOf("c1"), columnOf("c2")]).toEqual(["In progress", "Done"]);
    works("robin");
    await report("robin", "done");
    expect(carried("robin")).toEqual([{ board: "b1", card: "c1", settled: true }]);
  });

  it("takes a blocked card out of Blocked on any answer, its alert cleared", async () => {
    await reported("blocked");
    expect([columnOf("c1"), board().cards.c1.agentStatus]).toEqual(["Blocked", "blocked"]);
    await call("batman", "message_agent", { agent: "Robin", text: "Here is the key." });
    expect([columnOf("c1"), board().cards.c1.agentStatus]).toEqual(["In progress", undefined]);
  });

  it("clears the alert of a blocked card that stayed in progress, on a board with no Blocked column", async () => {
    nodesStore.getState().update("b1", makeBoard(["To do", "In progress", "Done"]));
    await reported("blocked");
    expect([columnOf("c1"), board().cards.c1.agentStatus]).toEqual(["In progress", "blocked"]);
    await call("batman", "message_agent", { agent: "Robin", text: "Here is the key." });
    expect([columnOf("c1"), board().cards.c1.agentStatus]).toEqual(["In progress", undefined]);
  });

  it("leaves a card the user moved since where they put it, and says so", async () => {
    await reported("done");
    userMoves("c1", "To do");
    expect(textOf(await call("batman", "message_agent", { agent: "Robin", text: "One follow-up.", title: "The gap" }))).toContain('Its card "Login" was moved to To do since its report, and stays there.');
    expect(columnOf("c1")).toBe("To do");
  });

  it("moves nothing for a peer's message, nor for one to an agent still at work", async () => {
    await reported("done");
    await call("aquaman", "message_agent", { agent: "Batman", text: "Hello.", title: "x" });
    expect(columnOf("c1")).toBe("Done");
    await call("batman", "message_agent", { agent: "Cyborg", text: "One more thing.", title: "x" });
    expect(changes()).toHaveLength(0);
  });
});

describe("a card an agent puts in progress by hand", () => {
  it("is carried by the linked agent its chip names, whichever comes first, the name or the move (16 min In progress after its report)", async () => {
    await call("batman", "update_board_card", { card: "c1", agent: "Robin" });
    expect(carried("robin")).toBeUndefined();
    expect(textOf(await call("batman", "move_board_card", { card: "c1", column: "In progress" }))).toContain('Robin carries "Login" now: its report moves it.');
    await call("batman", "move_board_card", { card: "c2", column: "In progress" });
    expect(board().cards.c2.held?.by).toBe("batman");
    expect(textOf(await call("batman", "update_board_card", { card: "c2", agent: "robin" }))).toContain('Robin carries "Logout" now');
    expect(board().cards.c2.held).toBeUndefined();
    await report("robin", "done");
    expect([columnOf("c1"), columnOf("c2")]).toEqual(["Done", "Done"]);
  });

  it("is carried too when it was named and moved before the message, while the agent rested on its report: the card it reported on stays in Done", async () => {
    await call("batman", "message_agent", { agent: "Robin", text: "Go.", card: "c1" });
    await report("robin", "done");
    await call("batman", "update_board_card", { card: "c2", agent: "Robin" });
    expect(textOf(await call("batman", "move_board_card", { card: "c2", column: "In progress" }))).toContain("No agent carries it");
    expect(textOf(await call("batman", "message_agent", { agent: "Robin", text: "Now the logout.", title: "Logout" }))).toContain('Robin carries "Logout" now: its report moves it.');
    expect(board().cards.c2.held).toBeUndefined();
    expect([columnOf("c1"), columnOf("c2")]).toEqual(["Done", "In progress"]);
    works("robin");
    await report("robin", "done");
    expect(columnOf("c2")).toBe("Done");
  });

  it("stays in To do, whatever its agent reports, once the user undid the move or dragged it back there", async () => {
    await call("batman", "update_board_card", { card: "c1", agent: "Robin" });
    await call("batman", "move_board_card", { card: "c1", column: "In progress" });
    expect(await changes().slice(-1)[0].undo!()).toEqual({ done: true });
    await call("batman", "message_agent", { agent: "Robin", text: "Go.", card: "c2" });
    userMoves("c2", "To do");
    const said = textOf(await report("robin", "done"));
    expect([columnOf("c1"), columnOf("c2")]).toEqual(["To do", "To do"]);
    expect(said).not.toContain("stands in Done");
    expect(board().cards.c2.notes).toBe("");
  });

  it("is held by who put it there when no agent is named, with no name written on it; each note on it says it still stands there (94 min In progress, finished)", async () => {
    expect(textOf(await call("batman", "move_board_card", { card: "c1", column: "In progress" }))).toContain("No agent carries it: move it to Done yourself");
    expect(board().cards.c1).toMatchObject({ held: { by: "batman" } });
    expect(board().cards.c1.agent).toBeUndefined();
    expect(textOf(await call("batman", "update_board_card", { card: "c1", append_notes: "CI green, worktree removed." }))).toContain('"Login" still stands in In progress: if it is finished, move it now');
    // Another agent's note on it neither takes it nor says it is theirs to move.
    scene = withBoardLink(scene, "cyborg", "b1");
    expect(textOf(await call("cyborg", "update_board_card", { card: "c1", append_notes: "Reviewed." }))).not.toContain("still stands");
    expect(board().cards.c1.held?.by).toBe("batman");
    await call("batman", "move_board_card", { card: "c1", column: "Done" });
    expect(board().cards.c1.held).toBeUndefined();
  });

  it("stays held when its chip names nobody known, or two, or an agent that is not running", async () => {
    await call("batman", "move_board_card", { card: "c1", column: "In progress" });
    expect(textOf(await call("batman", "update_board_card", { card: "c1", agent: "lead" }))).toContain("still stands");
    expect(board().cards.c1).toMatchObject({ agent: "lead", held: { by: "batman" } });
    terminalStatusStore.getState().set("robin", { state: "exited", code: 0 });
    await call("batman", "update_board_card", { card: "c1", agent: "Robin" });
    expect(carried("robin")).toBeUndefined();
    expect(board().cards.c1.held?.by).toBe("batman");
  });

  it("is handed on by its holder with spawn_agent's or message_agent's card", async () => {
    await call("batman", "move_board_card", { card: "c1", column: "In progress" });
    expect((await call("batman", "message_agent", { agent: "Robin", text: "Go on.", card: "c1" })).isError).not.toBe(true);
    expect(board().cards.c1.held).toBeUndefined();
    expect(carried("robin")).toEqual([{ board: "b1", card: "c1" }]);
  });

  it("comes back held when the move that let it go is undone, and one the user drags is nobody's", async () => {
    await call("batman", "move_board_card", { card: "c1", column: "In progress" });
    await call("batman", "move_board_card", { card: "c1", column: "Done" });
    expect(await changes().slice(-1)[0].undo!()).toEqual({ done: true });
    expect([columnOf("c1"), board().cards.c1.held?.by]).toEqual(["In progress", "batman"]);
    userMoves("c1", "To do");
    userMoves("c1", "In progress");
    expect(board().cards.c1.held).toBeUndefined();
  });

  it("is named in the report of a sub-agent that put it there: its report moves only what it carries", async () => {
    scene = withBoardLink(scene, "robin", "b1");
    await call("robin", "move_board_card", { card: "c2", column: "In progress" });
    expect(textOf(await report("robin", "done"))).toContain('You put "Logout" in In progress yourself, and no report moves it');
    expect(columnOf("c2")).toBe("In progress");
  });
});

describe("a board a running mission's Manager runs", () => {
  beforeEach(async () => {
    await nodesStore.getState().create("fleet", { workspaceId: "w1", kind: "fleet", payload: { name: "Chef", mission: { state: "en_cours", maxAgents: 4, members: [], name: "Auth", board: "b1" } } });
    scene = [...scene, at("fleet", "fleet", 6000)];
  });

  it("has nothing moved or held that nobody asked for by name", async () => {
    await call("batman", "move_board_card", { card: "c2", column: "In progress" });
    expect(board().cards.c2.held).toBeUndefined();
    await call("batman", "message_agent", { agent: "Robin", text: "Go.", card: "c1" });
    await report("robin", "done");
    await call("batman", "message_agent", { agent: "Robin", text: "One follow-up.", title: "The gap" });
    expect(columnOf("c1")).toBe("Done");
  });
});

describe("what linked_boards says of the agents on the cards", () => {
  it("gives where the one that carries a card stands, and who holds one that no agent carries", async () => {
    await call("batman", "message_agent", { agent: "Robin", text: "Go.", card: "c1" });
    await call("batman", "move_board_card", { card: "c2", column: "In progress" });
    terminalStatusStore.getState().set("robin", { state: "stopped" });
    const answered = textOf(await call("batman", "linked_boards"));
    expect(answered).toContain('"agent":"Robin","agent_state":"stopped"');
    expect(answered).toMatch(/"title":"Logout".*"held_by":"you, last touched 0 s ago"/);
  });
});
