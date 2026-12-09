// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { endMission } from "@/mission/launch";
import { NEW_MISSION, type Mission } from "@/mission/mission";
import { missionOf } from "@/mission/store";
import type { KanbanColumn } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import { modelRouterStore } from "@/app/modelRouterSetting";
import { fleetTool, managerTool } from "./fleetTools";

// `finish` with work left: queued tasks and cards still in To do or In progress.

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/mission/launch", () => ({ endMission: vi.fn(), mergeMission: vi.fn(), reassignTask: vi.fn(), deliveryPending: vi.fn(() => false) }));
vi.mock("@/agents/broadcast", () => ({ pauseAgents: vi.fn(() => Promise.resolve(1)) }));
vi.mock("@/agents/remoteControl", () => ({ setRemoteControl: vi.fn() }));
vi.mock("@/nodes/terminal/registry", () => ({ terminalText: vi.fn(() => ""), quietFor: vi.fn(() => 0), typedAgo: vi.fn(() => Infinity), freshText: vi.fn(() => ""), relaunchTerminal: vi.fn(() => Promise.resolve()) }));

const session = { title: "Chef", name: "Chef", agent: "claude" as const, cwd: "C:/p", shell: "default" as const, command: "", role: "orchestrator" as const };
const textOf = (result: { content: { text: string }[] }) => result.content[0].text;

const todo = (cardIds: string[]): KanbanColumn => ({ id: "todo", title: "To do", cardIds });
const doing = (cardIds: string[]): KanbanColumn => ({ id: "doing", title: "In progress", cardIds });
const blocked = (cardIds: string[]): KanbanColumn => ({ id: "stuck", title: "Blocked", cardIds });
const reported = (cardIds: string[]): KanbanColumn => ({ id: "sent", title: "Reported, not merged", cardIds });
const done = (cardIds: string[]): KanbanColumn => ({ id: "done", title: "Done", cardIds });

/** The mission's board with its columns: Login (c1) and Docs (c2) are the plan's tasks, Tests (c3) waits in the queue. */
async function setup(columns: KanbanColumn[], mission: Partial<Mission> = {}) {
  const card = (id: string, title: string) => ({ id, title, notes: "", priority: "none" as const });
  await nodesStore.getState().create("boss", { workspaceId: "w1", kind: "terminal", payload: { title: "Manager", name: "Manager", agent: "claude", cwd: "C:/p", shell: "default", command: "", role: "manager", fleet: "chef" } });
  await nodesStore.getState().create("board", {
    workspaceId: "w1",
    kind: "kanban",
    payload: { columns, cards: { c1: card("c1", "Login"), c2: card("c2", "Docs"), c3: card("c3", "Tests"), c9: card("c9", "Mine") }, orchestrator: { nodeId: "chef", columnId: "todo" } },
  });
  await nodesStore.getState().create("chef", {
    workspaceId: "w1",
    kind: "fleet",
    payload: {
      name: "Chef",
      session,
      mission: {
        ...NEW_MISSION,
        state: "en_cours",
        maxAgents: 4,
        manager: "boss",
        board: "board",
        startedAt: Date.now(),
        plan: [
          { title: "Login", brief: "b", agent: "Batman", budgetMin: 20, card: "c1" },
          { title: "Docs", brief: "b", agent: "Robin", budgetMin: 20, card: "c2" },
        ],
        members: [],
        ...mission,
      },
    },
  });
}

const finish = () => managerTool("boss", "terminer", { bilan: "Fini", check: ["Relire"] });
const stateNow = () => missionOf(nodesStore.getState().nodes.chef);

beforeEach(() => {
  modelRouterStore.setState({ on: false, levels: {} });
  mockIPC(() => undefined);
  vi.clearAllMocks();
  workspacesStore.setState({ activeId: "w1" });
});

describe("finish with work left", () => {
  it("is refused while a card of the plan is in progress, and names it; nothing changes", async () => {
    await setup([todo(["c9"]), doing(["c1"]), done(["c2"])]);
    const result = await finish();
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('1 task still to do or in progress: "Login"');
    expect(textOf(result)).toContain("stop_mission");
    expect(endMission).not.toHaveBeenCalled();
    // A refused call keeps nothing: no hand check, the mission runs on.
    expect(stateNow()).toMatchObject({ state: "en_cours" });
    expect(stateNow()).not.toHaveProperty("handChecks");
  });

  it("is refused while a card of the plan is in To do, and lists every one left", async () => {
    await setup([todo(["c1", "c2"]), doing([]), done([])]);
    const result = await finish();
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('2 tasks still to do or in progress: "Login", "Docs"');
    expect(endMission).not.toHaveBeenCalled();
  });

  it("is refused while a task waits in the queue, even with its card in To do on a board", async () => {
    await setup([todo(["c3"]), doing([]), done(["c1", "c2"])], { queue: [{ title: "Tests", brief: "b", budgetMin: 5, card: "c3" }] });
    const result = await finish();
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('"Tests"');
    expect(endMission).not.toHaveBeenCalled();
    // Done outside the queue (the card is in Done): it is no open task.
    nodesStore.getState().update("board", { columns: [todo([]), doing([]), done(["c1", "c2", "c3"])] });
    expect((await finish()).isError).not.toBe(true);
    expect(endMission).toHaveBeenCalledTimes(1);
  });

  it("is refused for a mission run the old way too", async () => {
    await setup([todo([]), doing(["c1"]), done(["c2"])], { manager: undefined, board: undefined });
    const result = await fleetTool("chef", "terminer", { bilan: "Fini" });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('"Login"');
    expect(endMission).not.toHaveBeenCalled();
  });

  it("ends the mission once every card is done, or put aside in Blocked or Reported, and a card the user keeps is none of its", async () => {
    // c9 is the user's own: in To do, it stays and holds nothing back.
    await setup([todo(["c9"]), doing([]), blocked(["c1"]), reported(["c2"]), done([])]);
    const result = await finish();
    expect(result.isError).not.toBe(true);
    expect(endMission).toHaveBeenCalledWith("chef", "Fini");
    expect(stateNow()?.handChecks).toEqual(["Relire"]);
  });

  it("goes through when the night is over: it finishes with what is done, the cards parked as the mission ends", async () => {
    await setup([todo(["c2"]), doing(["c1"]), done([])], { overnight: true, budgetMin: 60, startedAt: Date.now() - 2 * 3_600_000 });
    const result = await finish();
    expect(result.isError).not.toBe(true);
    expect(endMission).toHaveBeenCalledWith("chef", "Fini");
  });
});
