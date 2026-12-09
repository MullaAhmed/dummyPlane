// @vitest-environment happy-dom
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { withBoardLink } from "@/agents/wires";
import { createNodeElement, NODE_SIZE } from "@/canvas/nodeElement";
import { modelRouterStore } from "@/app/modelRouterSetting";
import { NEW_BOARD } from "@/kanban/fleetBoards";
import { missionOf } from "@/mission/store";
import type { KanbanPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import { fleetTool } from "./fleetTools";

// A Fleet's first plan may name the cards of the board its go-ahead would run the mission on, though only wired to it (A8b, Guard 2).

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/mission/launch", () => ({ endMission: vi.fn(), mergeMission: vi.fn(), reassignTask: vi.fn(), deliveryPending: vi.fn(() => false) }));
vi.mock("@/agents/broadcast", () => ({ pauseAgents: vi.fn(() => Promise.resolve(1)) }));
vi.mock("@/agents/remoteControl", () => ({ setRemoteControl: vi.fn() }));
vi.mock("@/nodes/terminal/registry", () => ({ terminalText: vi.fn(() => ""), quietFor: vi.fn(() => 0), typedAgo: vi.fn(() => Infinity), freshText: vi.fn(() => ""), relaunchTerminal: vi.fn(() => Promise.resolve()) }));
// The workspace's scene, on screen: the Fleet, its boards and the wires between them.
let scene: ExcalidrawElement[] = [];
vi.mock("@/agents/sceneAccess", () => ({
  sceneAccess: vi.fn(() => ({ shown: true, elements: () => scene, write: (elements: readonly ExcalidrawElement[]) => (scene = [...elements]) })),
}));

const session = { title: "Chef", name: "Chef", agent: "claude" as const, cwd: "C:/p", shell: "default" as const, command: "", role: "orchestrator" as const };
const at = (kind: "fleet" | "kanban", x: number, y: number, id: string) => {
  const { width, height } = NODE_SIZE[kind];
  return { ...createNodeElement(kind, { x: x + width / 2, y: y + height / 2 }), id };
};
const board = (cardId: string, title: string): KanbanPayload => ({
  columns: [
    { id: "todo", title: "To do", cardIds: [cardId] },
    { id: "done", title: "Done", cardIds: [] },
  ],
  cards: { [cardId]: { id: cardId, title, notes: "", priority: "none" } },
});
const textOf = (result: { content: { text: string }[] }) => result.content[0].text;
const sub = (card?: string) => ({ titre: "Login", consigne: "Do the login", agent: "nouveau", budget_min: 20, ...(card ? { card } : {}) });
const propose = (card?: string) => fleetTool("chef", "proposer_plan", { nom: "Auth", tache: "Do the card", sous_taches: [sub(card)] });
const missionNow = () => missionOf(nodesStore.getState().nodes.chef)!;

/** The Fleet, and the boards wired to it with "+ Link", in the order given. */
async function setup(wired: { id: string; card: string; title: string }[], mission: Record<string, unknown> = {}) {
  await nodesStore.getState().create("chef", { workspaceId: "w1", kind: "fleet", payload: { name: "Chef", session, mission: { state: "redaction", maxAgents: 4, members: [], ...mission } } });
  scene = [at("fleet", 0, 0, "chef")];
  for (const [i, { id, card, title }] of wired.entries()) {
    await nodesStore.getState().create(id, { workspaceId: "w1", kind: "kanban", payload: board(card, title) });
    scene = withBoardLink([...scene, at("kanban", 2000, 1000 * (i + 1), id)], "chef", id);
  }
}

beforeEach(() => {
  modelRouterStore.setState({ on: false, levels: {} });
  mockIPC(() => undefined);
  nodesStore.setState({ nodes: {} });
  workspacesStore.setState({ activeId: "w1" });
});

describe("propose_plan, the first plan of a mission", () => {
  it("may name a card of the board wired to the Fleet, the board its go-ahead would run the mission on", async () => {
    await setup([{ id: "k1", card: "c1", title: "Login" }]);
    const result = await propose("c1");
    expect(result.isError).toBeUndefined();
    expect(missionNow().state).toBe("plan");
    expect(missionNow().plan?.[0]).toMatchObject({ title: "Login", card: "c1" });
  });

  it("names the card of the first wired board, the default, and refuses one of a board that is not the one chosen", async () => {
    await setup([
      { id: "k1", card: "c1", title: "Login" },
      { id: "k2", card: "c2", title: "Docs" },
    ]);
    const refused = await propose("c2");
    expect(refused.isError).toBe(true);
    expect(textOf(refused)).toContain("c2");
    expect(missionNow().state).toBe("redaction");
    expect((await propose("c1")).isError).toBeUndefined();
  });

  it("follows the board the user picked: its cards, not the default's", async () => {
    await setup([
      { id: "k1", card: "c1", title: "Login" },
      { id: "k2", card: "c2", title: "Docs" },
    ], { boardChoice: "k2" });
    expect((await propose("c1")).isError).toBe(true);
    expect((await propose("c2")).isError).toBeUndefined();
  });

  it("names none of a wired board's cards when the user picked a new board", async () => {
    await setup([{ id: "k1", card: "c1", title: "Login" }], { boardChoice: NEW_BOARD });
    const refused = await propose("c1");
    expect(refused.isError).toBe(true);
    expect(missionNow().state).toBe("redaction");
    // Without a card, as before.
    expect((await propose()).isError).toBeUndefined();
  });
});
