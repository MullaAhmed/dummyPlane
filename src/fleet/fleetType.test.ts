// @vitest-environment happy-dom
import { STORED_FLEET_KIND } from "@/canvas/nodeElement";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { canvasStore } from "@/canvas/canvasStore";
import { fleetTypesStore } from "@/fleetTypes/store";
import { GENERIC_SWITCHES, type FleetType } from "@/fleetTypes/types";
import { nodesStore } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import { agentsStore } from "@/agents/agentsStore";
import { adoptCopies } from "@/agents/terminals";
import { addFleet, addFleetToGroup } from "./fleets";

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "i", NEVER: "n" }, newElementWith: (e: object, patch: object) => ({ ...e, ...patch }) }));
vi.mock("@/nodes/terminal/registry", () => ({ markForAutostart: vi.fn() }));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

const type = (id: string, name: string): FleetType => ({
  id,
  name,
  description: "",
  playbook: "",
  roles: [],
  phases: [],
  switches: { ...GENERIC_SWITCHES },
  maxActive: null,
  reportsFolder: "",
  scratchFolder: "",
  templateId: null,
});
const workspace = (id: string, projectId: string) => ({ id, projectId, name: id, position: 0, pantheon: null, kind: "canvas" as const, folder: null });

let scene: { id: string; isDeleted?: boolean; customData?: object; type?: string; frameId?: string | null }[] = [];
/** The settings the database holds, by key, and the keys of the fleet types read. */
let db: Map<string, unknown>;
let typeReads: string[];
let readFails: boolean;

beforeEach(() => {
  db = new Map([["fleetTypes.p1", { types: [type("t-audit", "Design audit"), type("t-bugs", "Bug sweep")] }]]);
  typeReads = [];
  readFails = false;
  mockIPC((cmd, args) => {
    const key = (args as { key?: string } | undefined)?.key ?? "";
    if (cmd !== "get_setting") return undefined;
    if (key.startsWith("fleetTypes.")) {
      typeReads.push(key);
      if (readFails) throw { kind: "db", message: "database is locked" };
    }
    return db.get(key) ?? null;
  });
  vi.clearAllMocks();
  fleetTypesStore.setState({ byProject: {}, status: {} });
  workspacesStore.setState({ projectId: "p1", workspaces: [workspace("w1", "p1")], activeId: "w1", status: "ready" });
  agentsStore.setState({ agents: [{ id: "claude", available: true }], shells: [], loaded: true });
  scene = [];
  canvasStore.setState({
    api: {
      getSceneElementsIncludingDeleted: () => scene,
      getSceneElements: () => scene,
      updateScene: ({ elements }: { elements?: typeof scene }) => {
        if (elements) scene = elements;
      },
    } as unknown as ExcalidrawImperativeAPI,
  });
});
afterEach(() => {
  clearMocks();
  fleetTypesStore.setState({ byProject: {}, status: {} });
  workspacesStore.setState({ projectId: null, workspaces: [], activeId: null });
});

const payloadOf = (id: string) => nodesStore.getState().nodes[id]?.payload as { name: string; fleetTypeId?: string };

describe("a new fleet remembers its type", () => {
  it("stores the id of a type the project has, on the payload", async () => {
    const id = await addFleet("w1", { x: 0, y: 0 }, "t-audit");
    expect(payloadOf(id!).fleetTypeId).toBe("t-audit");
    expect(payloadOf(id!).name).toBe("Fleet");
  });

  it("stores nothing for a type the project no longer has: the fleet is Generic, never a dangling id", async () => {
    const id = await addFleet("w1", { x: 0, y: 0 }, "t-deleted");
    expect(id).not.toBeNull();
    expect("fleetTypeId" in payloadOf(id!)).toBe(false);
  });

  it("stores nothing for another project's type", async () => {
    workspacesStore.setState({ workspaces: [workspace("w1", "p1"), workspace("w2", "p2")] });
    db.set("fleetTypes.p2", { types: [type("t-other", "Code review")] });
    const id = await addFleet("w2", { x: 0, y: 0 }, "t-audit");
    expect("fleetTypeId" in payloadOf(id!)).toBe(false);
    const other = await addFleet("w2", { x: 600, y: 0 }, "t-other");
    expect(payloadOf(other!).fleetTypeId).toBe("t-other");
  });

  it("makes a Generic fleet, and does not read the fleet types, when no type is given", async () => {
    const id = await addFleet("w1", { x: 0, y: 0 });
    expect("fleetTypeId" in payloadOf(id!)).toBe(false);
    expect(typeReads).toEqual([]);
  });

  it("makes the fleet Generic, not no fleet, when the fleet types cannot be read", async () => {
    readFails = true;
    const id = await addFleet("w1", { x: 0, y: 0 }, "t-audit");
    expect(id).not.toBeNull();
    expect("fleetTypeId" in payloadOf(id!)).toBe(false);
  });

  it("stores the type of a fleet linked to a group", async () => {
    scene = [{ id: "g1", type: "frame", x: 1000, y: 0, width: 600, height: 400, isDeleted: false, frameId: null, customData: { dummyplane: { kind: "group", role: "backend", pantheon: "egypt" } } } as never];
    canvasStore.setState({
      frames: [{ id: "g1", name: "G", x: 1000, y: 0, width: 600, height: 400, group: { role: "backend", pantheon: "egypt" }, memberIds: [] }],
    });
    const typed = await addFleetToGroup("g1", "t-bugs");
    expect(payloadOf(typed!).fleetTypeId).toBe("t-bugs");
    const plain = await addFleetToGroup("g1");
    expect("fleetTypeId" in payloadOf(plain!)).toBe(false);
  });

  it("keeps the type of a copied fleet, as long as the project has it", async () => {
    await nodesStore.getState().create("chef", { workspaceId: "w1", kind: "fleet", payload: { name: "Chef", fleetTypeId: "t-audit" } });
    await nodesStore.getState().create("vieux", { workspaceId: "w1", kind: "fleet", payload: { name: "Vieux", fleetTypeId: "t-deleted" } });
    scene = [
      { id: "copie", type: "embeddable", customData: { kind: STORED_FLEET_KIND }, frameId: null },
      { id: "copie-vieux", type: "embeddable", customData: { kind: STORED_FLEET_KIND }, frameId: null },
    ];
    await adoptCopies("w1", [
      { id: "copie", sourceId: "chef" },
      { id: "copie-vieux", sourceId: "vieux" },
    ]);
    expect(nodesStore.getState().nodes.copie.payload).toEqual({ name: "Chef", fleetTypeId: "t-audit" });
    expect(nodesStore.getState().nodes["copie-vieux"].payload).toEqual({ name: "Vieux" });
  });
});
