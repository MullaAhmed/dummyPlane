// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { agentPresetsStore, type AgentPreset } from "@/agentPresets";
import { modelRouterStore } from "@/app/modelRouterSetting";
import { fleetTypesStore } from "@/fleetTypes/store";
import { GENERIC_SWITCHES, type FleetRole, type FleetType } from "@/fleetTypes/types";
import { messages } from "@/i18n";
import type { Member, Mission, SubTask } from "@/mission/mission";
import { missionOf } from "@/mission/store";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspacesStore } from "@/store/workspaces";
import { agentMessages } from "./messages";
import { answer } from "./router";

/**
 * `hand_off` inside the team of a typed fleet (docs/design/fleets.md, "Hand-off inside the team"): its lanes are its
 * roster's roles, read from the fleet type; a role brings its preset, its cap and its level, and works in its phases.
 * A Generic fleet's lanes are in `./handOff.test.ts`.
 */

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "immediately" } }));
vi.mock("@/nodes/terminal/registry", () => ({ terminalText: vi.fn(() => "") }));
vi.mock("@/agents/talkWires", () => ({ talk: vi.fn() }));
vi.mock("@/mission/events", () => ({ notify: vi.fn() }));
vi.mock("@/mission/queue", () => ({ pumpQueue: vi.fn(() => Promise.resolve()), giveNext: vi.fn(), afterReport: vi.fn(), settleQueue: vi.fn() }));
vi.mock("@/mission/launch", () => ({ endMission: vi.fn(), mergeMission: vi.fn(), reassignTask: vi.fn(), deliveryPending: vi.fn(() => false), oneMergeAtATime: vi.fn((_worktree: string, merge: () => Promise<unknown>) => merge()) }));
vi.mock("@/ipc/mission", () => ({
  missionProbe: vi.fn(() => Promise.resolve([{ uncommitted: false, head: "h1" }])),
  missionMerge: vi.fn(() => Promise.resolve({ merge: { kind: "merged" }, uncommitted: false, unsigned: false, head: "h2" })),
}));
vi.mock("@/fleetTypes/ipc", () => ({ readSavedFleetTypes: vi.fn(() => Promise.resolve({ types: [] })), saveFleetTypes: vi.fn() }));
vi.mock("@/ipc/fleetScratch", () => ({ fleetScratchFolder: vi.fn() }));

const KIT: AgentPreset = { id: "id-fixer", name: "Fixer kit", agent: "claude", model: null, effort: null, permission: null, skills: [], plugins: [], mcpServers: [], subagents: [], carriedMcpServers: [], instructions: "" };
const role = (name: string, extra: Partial<FleetRole> = {}): FleetRole => ({ name, description: "", presetId: null, level: null, maxAtOnce: null, isolation: "own", ...extra });
const SWEEP: FleetType = {
  id: "t-sweep",
  name: "Bug sweep",
  description: "",
  playbook: "",
  roles: [role("Reproducer"), role("Fixer", { presetId: KIT.id, level: "eleve", maxAtOnce: 2 }), role("Verifier", { maxAtOnce: 1 })],
  phases: [],
  switches: { ...GENERIC_SWITCHES },
  maxActive: null,
  reportsFolder: "",
  scratchFolder: "",
  templateId: null,
};
const FIXER = { name: "Fixer", maxAtOnce: 2 };
const H = () => messages(agentMessages).handOff;
const terminal = (name: string, extra: object = {}) => ({ title: name, name, agent: "claude" as const, cwd: "C:/p", shell: "default" as const, command: "", ...extra });
const member = (nodeId: string, name: string, task: string, lane: string): Member => ({ nodeId, name, task, lane, budgetMin: 10, linked: false, branch: `dummyplane/x-${nodeId}`, worktree: `C:/w/${nodeId}`, sentAt: 1 });
const planned = (title: string, extra: Partial<SubTask>): SubTask => ({ title, brief: `do ${title}`, agent: "nouveau", budgetMin: 10, ...extra });
const call = (args: Record<string, unknown>) => answer({ callId: 1, nodeId: "robin", method: "tools/call", params: { name: "hand_off", arguments: args } }) as Promise<{ content: { text: string }[]; isError?: boolean }>;
const textOf = (result: { content: { text: string }[] }) => result.content[0].text;
const missionNow = () => missionOf(nodesStore.getState().nodes.chef)!;
const queueOf = () => missionNow().queue ?? [];
const storeHas = (...types: FleetType[]) => fleetTypesStore.setState({ byProject: { p1: { types } }, status: { p1: "ready" } });
const setMission = (extra: Partial<Mission> = {}) =>
  nodesStore.getState().update("chef", {
    mission: {
      state: "en_cours",
      maxAgents: 4,
      startedAt: 1,
      manager: "boss",
      branch: "dummyplane/x",
      worktree: "C:/w/x",
      plan: [planned("Repro crash", { role: { name: "Reproducer" } }), planned("Fix typo", { role: FIXER, preset: { id: KIT.id, name: KIT.name } })],
      members: [member("robin", "Robin", "Repro crash", "Reproducer"), member("thor", "Thor", "Fix typo", "Fixer")],
      ...extra,
    } satisfies Mission,
  });

beforeEach(async () => {
  mockIPC(() => undefined);
  modelRouterStore.setState({ on: false, levels: {} });
  workspacesStore.setState({ activeId: "w1", projectId: "p1", workspaces: [{ id: "w1", projectId: "p1", name: "A", position: 0, pantheon: null, kind: "canvas", folder: null }] });
  agentPresetsStore.setState({ byProject: { p1: { presets: [KIT], defaultId: null, subagentDefaultId: null } }, status: { p1: "ready" }, deleted: {}, version: 0 });
  storeHas(SWEEP);
  nodesStore.setState({ nodes: {} });
  const create = nodesStore.getState().create;
  await create("chef", { workspaceId: "w1", kind: "fleet", payload: { name: "Chef", fleetTypeId: SWEEP.id, session: terminal("Chef", { role: "orchestrator" }) } });
  await create("boss", { workspaceId: "w1", kind: "terminal", payload: terminal("Manager", { role: "manager", fleet: "chef" }) });
  await create("robin", { workspaceId: "w1", kind: "terminal", payload: terminal("Robin") });
  await create("thor", { workspaceId: "w1", kind: "terminal", payload: terminal("Thor") });
  for (const id of ["chef", "boss", "robin", "thor"]) terminalStatusStore.getState().set(id, { state: "running" });
  setMission();
});

describe("hand_off to a role of a typed fleet's roster", () => {
  it("queues a new task in the role, with its preset, its cap and its level", async () => {
    const result = await call({ to: "fixer", why: "it needs a fix", title: "Fix crash", brief: "Fix the crash" });
    expect(textOf(result)).toBe(H().teamQueued("Fix crash", "Fixer", 1));
    expect(queueOf()).toEqual([expect.objectContaining({ title: "Fix crash", role: FIXER, preset: { id: KIT.id, name: KIT.name }, level: "eleve", handoffs: [expect.objectContaining({ from: "Robin", to: "Fixer" })] })]);
    // The role is the lane: no Generic lane beside it.
    expect(queueOf()[0]).not.toHaveProperty("lane");
  });

  it("reaches a role nobody works in yet, and a teammate's role by the teammate's name", async () => {
    await call({ to: "Verifier", why: "check it", title: "Check it", brief: "Check it" });
    await call({ to: "Thor", why: "yours", title: "Fix more", brief: "Fix more" });
    expect(queueOf().map((task) => [task.title, task.role?.name, task.handoffs?.[0].teammate])).toEqual([
      ["Check it", "Verifier", undefined],
      ["Fix more", "Fixer", "Thor"],
    ]);
  });

  it("moves its own task to the role, which brings its kit in place of the old one", async () => {
    const result = await call({ to: "Fixer", why: "reproduced, now fix it", own: true });
    expect(result.isError).toBeFalsy();
    expect(queueOf()[0]).toMatchObject({ title: "Repro crash", role: FIXER, preset: { id: KIT.id }, level: "eleve", handoffs: [{ from: "Robin", to: "Fixer", own: true }] });
    expect(missionNow().members[0]).toMatchObject({ abandoned: true, handedOff: { to: "Fixer" } });
  });

  it("refuses a name off the roster, listing every role of it, planned or not", async () => {
    const result = await call({ to: "Ghost", why: "w", title: "T", brief: "b" });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(H().noLane("Ghost", "Reproducer, Fixer, Verifier", "Thor (lane Fixer)"));
    expect(queueOf()).toEqual([]);
  });

  it("refuses a role that does not work in the mission's current phase, naming those that do", async () => {
    const flow = { phases: [{ title: "Triage", gate: "", roles: ["Reproducer"] }, { title: "Fix", gate: "", roles: ["Fixer"] }], approval: "whole" as const, opened: ["Triage"], planned: ["Triage", "Fix"] };
    setMission({ flow });
    const result = await call({ to: "Fixer", why: "w", title: "Fix crash", brief: "b" });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(H().roleNotInPhase("Fixer", "Triage", ["Reproducer"]));
    expect(queueOf()).toEqual([]);
  });

  it("still reaches a role of the mission once its fleet type is deleted, as its tasks were planned with", async () => {
    storeHas();
    await call({ to: "Fixer", why: "w", title: "Fix crash", brief: "b" });
    expect(queueOf()).toEqual([expect.objectContaining({ title: "Fix crash", role: FIXER, preset: { id: KIT.id, name: KIT.name } })]);
    expect((await call({ to: "Ghost", why: "w", title: "T", brief: "b" })).isError).toBe(true);
  });
});
