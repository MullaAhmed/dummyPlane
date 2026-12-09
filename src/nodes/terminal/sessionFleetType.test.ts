// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { fleetTypesStore } from "@/fleetTypes/store";
import { GENERIC_SWITCHES, type FleetType } from "@/fleetTypes/types";
import type { Mission } from "@/mission/mission";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspacesStore } from "@/store/workspaces";
import { fleetSession } from "./launch";
import { startSession, type TermSink } from "./session";
import type { TerminalPayload } from "@/nodes/types";

/**
 * What a launch hands Rust of a typed fleet (docs/design/fleets.md, "How it applies"): the type's block after the role
 * of its Fleet and of its Manager (`fleetType`), and the folders its Claude sessions are granted (`addDirs`). A Generic
 * fleet's launch carries neither.
 */

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/ipc/fleetScratch", () => ({ fleetScratchFolder: vi.fn(async ({ template, mission }: { template: string; mission?: string }) => template.replace("{tmp}", "C:/Temp/dummyplane/p1").split("{mission}").join(mission ?? "{mission}")) }));
vi.mock("@/fleetTypes/ipc", () => ({ readSavedFleetTypes: vi.fn(() => Promise.resolve({ types: [] })), saveFleetTypes: vi.fn() }));

const AUDIT: FleetType = {
  id: "t-audit",
  name: "Design audit",
  description: "Audit a UI.",
  playbook: "Capture, then audit.",
  roles: [{ name: "Auditor", description: "Audits one screen.", presetId: null, level: null, maxAtOnce: 2, isolation: "own" }],
  phases: [],
  switches: { ...GENERIC_SWITCHES },
  maxActive: null,
  reportsFolder: "docs/audits/{mission}",
  scratchFolder: "{tmp}/x/{mission}",
  templateId: null,
};
const SCRATCH = "C:/Temp/dummyplane/p1/x/auth";

function fakeTerm() {
  const term: TermSink = { cols: 100, rows: 30, write: () => undefined };
  return term;
}

type Block = { fleetType?: string; addDirs?: string[] };
type Spec = { launch?: Block; claude?: Block; codex?: Block };
let specs: Spec[];

const mission = (extra: Partial<Mission> = {}): Mission => ({ state: "en_cours", maxAgents: 4, members: [], name: "Auth", ...extra });

/** Starts the fleet "chef" (typed or not, in mission `m`) and answers the spec Rust was handed. */
async function startFleet(options: { typed?: boolean; agent?: "claude" | "codex"; mission?: Mission } = {}): Promise<Spec> {
  const session = fleetSession("Chef", { cwd: "C:/code/proj", shell: "default" }, options.agent ?? "claude");
  await nodesStore.getState().create("chef", {
    workspaceId: "w1",
    kind: "fleet",
    payload: { name: "Chef", session, ...(options.typed === false ? {} : { fleetTypeId: AUDIT.id }), ...(options.mission ? { mission: options.mission } : {}) },
  });
  await startSession("chef", fakeTerm(), session, "new");
  return specs[specs.length - 1];
}

async function startTerminal(id: string, extra: Partial<TerminalPayload>): Promise<Spec> {
  const payload: TerminalPayload = { title: id, name: id, agent: "claude", cwd: "C:/code/proj", shell: "default", command: "", claudeSessionId: `${id}-s`, ...extra };
  await nodesStore.getState().create(id, { workspaceId: "w1", kind: "terminal", payload });
  await startSession(id, fakeTerm(), payload, "new");
  return specs[specs.length - 1];
}

beforeEach(() => {
  specs = [];
  mockIPC((cmd, args) => {
    if (cmd === "pty_spawn") specs.push((args as { spec: Spec }).spec);
    return 1;
  });
  nodesStore.setState({ nodes: {} });
  terminalStatusStore.setState({ statuses: {}, restarts: {} });
  workspacesStore.setState({ activeId: "w1", projectId: "p1", workspaces: [{ id: "w1", projectId: "p1", name: "A", position: 0, pantheon: null, kind: "canvas", folder: null }] });
  fleetTypesStore.setState({ byProject: { p1: { types: [AUDIT] } }, status: { p1: "ready" } });
});
afterEach(() => clearMocks());

describe("the launch of a typed fleet's Fleet", () => {
  it("carries the type's block after its role, and its mission's scratch folder once the go-ahead made it", async () => {
    const spec = await startFleet({ mission: mission({ folders: { reports: "docs/audits/auth", scratch: SCRATCH } }) });
    expect(spec.claude?.fleetType).toContain("This fleet's type is Design audit");
    expect(spec.claude?.fleetType).toContain(`Scratch folder, outside the repo: ${SCRATCH}.`);
    expect(spec.claude?.addDirs).toEqual([SCRATCH]);
    // The launch block of every CLI says the same, for Rust to read.
    expect(spec.launch).toMatchObject({ fleetType: spec.claude?.fleetType, addDirs: [SCRATCH] });
  });

  it("carries the block before the go-ahead, but no folder yet: its mission has none", async () => {
    const spec = await startFleet({ mission: mission({ state: "plan" }) });
    expect(spec.claude?.fleetType).toContain("This fleet's type is Design audit");
    expect(spec.claude?.fleetType).toContain("{mission} being the mission's slug");
    expect(spec.claude).not.toHaveProperty("addDirs");
    nodesStore.setState({ nodes: {} });
    const fresh = await startFleet();
    expect(fresh.claude?.fleetType).toContain("This fleet's type is Design audit");
    expect(fresh.claude).not.toHaveProperty("addDirs");
  });

  it("carries it on Codex too, in its profile, with no folder granted", async () => {
    const spec = await startFleet({ agent: "codex", mission: mission({ folders: { scratch: SCRATCH } }) });
    expect(spec.codex?.fleetType).toContain("This fleet's type is Design audit");
    expect(spec.claude).toBeUndefined();
    expect(spec.codex).not.toHaveProperty("addDirs");
    expect(spec.launch?.fleetType).toBe(spec.codex?.fleetType);
    // Codex takes `--add-dir` too, from its launch block.
    expect(spec.launch?.addDirs).toEqual([SCRATCH]);
  });

  it("carries the one line of a type deleted since: it runs as Generic", async () => {
    fleetTypesStore.setState({ byProject: { p1: { types: [] } }, status: { p1: "ready" } });
    const spec = await startFleet();
    expect(spec.claude?.fleetType).toBe("This fleet was made with a fleet type since deleted: it runs as Generic, with no playbook, roster or phases. Name presets, not roles.");
  });
});

describe("the launch of a Generic fleet's Fleet", () => {
  it("carries neither a block nor a folder: its launch is as it was", async () => {
    const spec = await startFleet({ typed: false, mission: mission() });
    expect(spec.claude).toBeDefined();
    expect(spec.claude).not.toHaveProperty("fleetType");
    expect(spec.claude).not.toHaveProperty("addDirs");
    expect(spec.launch).not.toHaveProperty("fleetType");
    expect(spec.launch).not.toHaveProperty("addDirs");
    expect(fleetTypesStore.getState().status.p1).toBe("ready");
  });

  it("carries none on Codex either", async () => {
    const spec = await startFleet({ typed: false, agent: "codex" });
    expect(spec.codex).toBeDefined();
    expect(spec.codex).not.toHaveProperty("fleetType");
  });
});

describe("the launch of a typed mission's Manager and agents", () => {
  beforeEach(async () => {
    await nodesStore.getState().create("chef", {
      workspaceId: "w1",
      kind: "fleet",
      payload: { name: "Chef", session: fleetSession("Chef", { cwd: "C:/code/proj", shell: "default" }, "claude"), fleetTypeId: AUDIT.id, mission: mission({ folders: { scratch: SCRATCH } }) },
    });
  });

  it("gives the Manager the type's block, as the mission's, and the folders it was made with", async () => {
    const spec = await startTerminal("m1", { name: "Manager", role: "manager", fleet: "chef", addDirs: [SCRATCH] });
    expect(spec.claude?.fleetType).toContain("This mission's fleet type is Design audit");
    expect(spec.claude?.addDirs).toEqual([SCRATCH]);
  });

  it("gives the Manager on Codex the block in its profile and no folder", async () => {
    const spec = await startTerminal("m1", { name: "Manager", agent: "codex", role: "manager", fleet: "chef" });
    expect(spec.codex?.fleetType).toContain("This mission's fleet type is Design audit");
    expect(spec.codex).not.toHaveProperty("addDirs");
  });

  it("gives a team agent the folders it was made with, and no block: only the Fleet and its Manager read the type", async () => {
    const spec = await startTerminal("t1", { spawnedBy: "m1", addDirs: [SCRATCH, "D:/other"] });
    expect(spec.claude?.addDirs).toEqual([SCRATCH, "D:/other"]);
    expect(spec.claude).not.toHaveProperty("fleetType");
  });

  it("gives an agent that was granted none no folder", async () => {
    const spec = await startTerminal("t1", {});
    expect(spec.claude).not.toHaveProperty("addDirs");
    expect(spec.claude).not.toHaveProperty("fleetType");
  });

  it("gives a Codex agent no folder, whatever its payload holds", async () => {
    const spec = await startTerminal("t1", { agent: "codex", addDirs: [SCRATCH] });
    expect(spec.codex).not.toHaveProperty("addDirs");
  });
});

describe("the launch of a Generic fleet's Manager", () => {
  it("carries no block: its prompt is as it was", async () => {
    await nodesStore.getState().create("chef", {
      workspaceId: "w1",
      kind: "fleet",
      payload: { name: "Chef", session: fleetSession("Chef", { cwd: "C:/code/proj", shell: "default" }, "claude"), mission: mission() },
    });
    const spec = await startTerminal("m1", { name: "Manager", role: "manager", fleet: "chef" });
    expect(spec.claude).not.toHaveProperty("fleetType");
    expect(spec.claude).not.toHaveProperty("addDirs");
  });
});
