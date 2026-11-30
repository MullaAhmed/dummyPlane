// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { canvasStore } from "@/canvas/canvasStore";
import { framesFromScene } from "@/canvas/groups";
import { agentsStore } from "@/agents/agentsStore";
import { STORED_FLEET_KIND } from "@/canvas/nodeElement";
import { fleetTypesStore } from "@/fleetTypes/store";
import { GENERIC_SWITCHES } from "@/fleetTypes/types";
import { nodesStore } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import { deployPreset } from "./deploy";
import { captureCurrentTeam, liveDeployDeps } from "./live";
import type { TeamPreset } from "./model";

vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { IMMEDIATELY: "i", NEVER: "n" },
  newElementWith: (e: object, patch: object) => ({ ...e, ...patch }),
}));
vi.mock("@/nodes/terminal/registry", () => ({ markForAutostart: vi.fn() }));

let scene: ExcalidrawElement[] = [];

beforeEach(() => {
  mockIPC((cmd) => (cmd === "list_agents" ? [{ id: "claude", available: true, binary: "claude" }] : undefined));
  scene = [];
  agentsStore.setState({ agents: [{ id: "claude", available: true }] as never, loaded: true });
  workspacesStore.setState({ activeId: "w1" });
  canvasStore.setState({
    frames: [],
    api: {
      getSceneElements: () => scene.filter((e) => !e.isDeleted),
      getSceneElementsIncludingDeleted: () => scene,
      // As in the app: the frames follow Excalidraw's onChange, after React's commit.
      updateScene: ({ elements }: { elements?: ExcalidrawElement[] }) => {
        if (!elements) return;
        scene = elements;
        setTimeout(() => canvasStore.getState().setFrames(framesFromScene(scene)), 0);
      },
      getAppState: () => ({ width: 1400, height: 800 }),
      scrollToContent: vi.fn(),
    } as unknown as ExcalidrawImperativeAPI,
  });
});
afterEach(() => {
  clearMocks();
  canvasStore.setState({ api: null, frames: [] });
});

it("links the fleet of the last group it posed, whose frame the canvas has not told yet (review)", async () => {
  const preset: TeamPreset = {
    id: "p",
    name: "Dev HQ",
    savedAt: 1,
    groups: [{ name: "Front", role: "general", agents: ["claude"], x: 0, y: 0 }],
    fleets: [{ name: "Chef", groups: [0] }],
  };
  const result = await deployPreset(preset, await liveDeployDeps());
  expect(result).toMatchObject({ groups: 1, fleets: 1, fleetsSkipped: 0 });
});

/** A team preset is not tied to a project: it keeps a fleet's type by id, and the project it is deployed in vouches for it. */
describe("a fleet's type in a team preset", () => {
  const audit = { id: "t-audit", name: "Design audit", description: "", playbook: "", roles: [], phases: [], switches: { ...GENERIC_SWITCHES }, maxActive: null, reportsFolder: "", scratchFolder: "", templateId: null };
  const workspace = { id: "w1", projectId: "p1", name: "w1", position: 0, pantheon: null, kind: "canvas" as const, folder: null };
  const deployed = (): { payload: { fleetTypeId?: string } }[] => Object.values(nodesStore.getState().nodes).filter((n) => n.kind === "fleet") as never;
  const preset = (fleetTypeId?: string): TeamPreset => ({
    id: "p",
    name: "Dev HQ",
    savedAt: 1,
    groups: [{ name: "Front", role: "general", agents: ["claude"], x: 0, y: 0 }],
    fleets: [{ name: "Chef", groups: [0], ...(fleetTypeId ? { fleetTypeId } : {}) }],
  });

  beforeEach(() => {
    nodesStore.setState({ nodes: {} });
    workspacesStore.setState({ projectId: "p1", workspaces: [workspace], activeId: "w1", status: "ready" });
    fleetTypesStore.setState({ byProject: { p1: { types: [audit] } }, status: { p1: "ready" } });
  });
  afterEach(() => {
    nodesStore.setState({ nodes: {} });
    fleetTypesStore.setState({ byProject: {}, status: {} });
    workspacesStore.setState({ projectId: null, workspaces: [], activeId: null });
  });

  it("deploys a typed fleet typed when the project has the type, and Generic when it does not", async () => {
    await deployPreset(preset("t-audit"), await liveDeployDeps());
    expect(deployed().map((n) => n.payload.fleetTypeId)).toEqual(["t-audit"]);
    nodesStore.setState({ nodes: {} });
    await deployPreset(preset("t-from-another-project"), await liveDeployDeps());
    expect(deployed()).toHaveLength(1);
    expect("fleetTypeId" in deployed()[0].payload).toBe(false);
  });

  it("deploys a preset saved before fleet types as Generic", async () => {
    await deployPreset(preset(), await liveDeployDeps());
    expect("fleetTypeId" in deployed()[0].payload).toBe(false);
  });

  it("saves the team on screen with each fleet's type", async () => {
    scene = [{ id: "chef", type: "embeddable", customData: { kind: STORED_FLEET_KIND } }, { id: "seul", type: "embeddable", customData: { kind: STORED_FLEET_KIND } }] as never;
    nodesStore.setState({
      nodes: {
        a1: { workspaceId: "w1", kind: "terminal", payload: { agent: "claude" } } as never,
        chef: { workspaceId: "w1", kind: "fleet", payload: { name: "Chef", fleetTypeId: "t-audit" } } as never,
        seul: { workspaceId: "w1", kind: "fleet", payload: { name: "Seul" } } as never,
      },
    });
    canvasStore.setState({
      frames: [{ id: "g1", name: "G", x: 0, y: 0, width: 600, height: 400, group: { role: "general", pantheon: "greek" }, memberIds: ["a1"] }] as never,
      links: { chef: { groupIds: ["g1"], nodeIds: [] }, seul: { groupIds: ["g1"], nodeIds: [] } },
    });
    const captured = captureCurrentTeam("Dev HQ");
    expect(captured).not.toBeNull();
    expect(captured).not.toBe("noCanvas");
    expect((captured as TeamPreset).fleets).toEqual([{ name: "Chef", groups: [0], fleetTypeId: "t-audit" }, { name: "Seul", groups: [0] }]);
    canvasStore.setState({ links: {} });
  });
});
