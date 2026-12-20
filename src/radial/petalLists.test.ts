// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CommandContext } from "@/commands/command";
import { pendingUiRequest } from "@/commands/uiRequests";
import { agentsStore } from "@/agents/agentsStore";
import { canvasStore } from "@/canvas/canvasStore";
import { addAgentToGroup } from "@/agents/groups";
import { placeFleet } from "@/agents/quickActions";
import { addFleetToGroup } from "@/fleet/fleets";
import { fleetTypesStore } from "@/fleetTypes/store";
import { workspacesStore } from "@/store/workspaces";
import { levelView, lineAt, openArc, pagesOf } from "./arc";
import { chooseSlot } from "./choose";
import { openRadial, radialStore } from "./radialState";
import { arcOf, lineOf, RINGS } from "./rings";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/agents/groups", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/agents/groups")>()), addAgentToGroup: vi.fn(async () => undefined) }));
vi.mock("@/fleet/fleets", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/fleet/fleets")>()), addFleetToGroup: vi.fn(async () => null) }));
vi.mock("@/agents/quickActions", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/agents/quickActions")>()), placeFleet: vi.fn() }));

const realLoad = fleetTypesStore.getState().load;
const ctx: CommandContext = { project: true, workspaceId: "w1", terminalCount: 1, terminalId: null, groupId: "g1", at: { x: 40, y: 60 } };
const GROUP_ADD = RINGS.group[0]!;
const GROUP_LINK = RINGS.group[2]!;
const CANVAS_FLEET = RINGS.canvas[3]!;
const ring = () => radialStore.getState().ring!;
const found = (...ids: string[]) => agentsStore.setState({ loaded: true, agents: ids.map((id) => ({ id, available: true })) } as never);
const typeOf = (i: number) => ({ id: `t${i}`, name: `Type ${i}`, description: i === 1 ? "Reviews the code" : "", playbook: "", roles: [], phases: [], switches: {} }) as never;
const withTypes = (count: number, status: "ready" | "loading" | "error" = "ready") =>
  fleetTypesStore.setState({ status: { p1: status }, byProject: { p1: { types: Array.from({ length: count }, (_, i) => typeOf(i + 1)) } } } as never);
const entries = (slot = GROUP_ADD, context = ctx) => arcOf(slot, context)!.slots.map((entry) => lineOf(entry, arcOf(slot, context)!.context)!);
const open = (kind: "canvas" | "group") =>
  openRadial({ kind, client: { x: 300, y: 300 }, center: { x: 300, y: 300 }, context: { ...ctx }, pressed: false, sliding: false, hovered: null });

beforeEach(() => {
  vi.mocked(addAgentToGroup).mockClear();
  vi.mocked(addFleetToGroup).mockClear();
  vi.mocked(placeFleet).mockClear();
  radialStore.setState({ ring: null });
  canvasStore.setState({ frames: [{ id: "g1", name: "Serveurs", x: 0, y: 0, width: 10, height: 10, group: { role: "backend", pantheon: "egypt" }, memberIds: [] }] } as never);
  workspacesStore.setState({ workspaces: [{ id: "w1", projectId: "p1" }], activeId: "w1", projectId: "p1" } as never);
  withTypes(0);
  fleetTypesStore.setState({ load: realLoad });
  found("claude", "codex", "gemini", "shell", "custom");
});
afterEach(() => vi.restoreAllMocks());

describe("the group ring's Add agent opens a level of the agents", () => {
  it("lists the agents the group menu's list offers, in its order, the Shell with them and the default agent marked", () => {
    expect(lineOf(GROUP_ADD, ctx)).toMatchObject({ opens: true, enabled: true });
    const lines = entries();
    expect(lines.map((line) => line.label)).toEqual(["Claude", "Codex", "Gemini", "Terminal"]);
    expect(lines.map((line) => line.marked)).toEqual([true, false, false, false]);
  });

  it("adds the agent a pick names to the group, from the ring's press: no list opens at the pointer", async () => {
    open("group");
    chooseSlot(0, { keyboard: true });
    expect(ring().arc?.label).toBe("Add an agent…");
    expect(pendingUiRequest()).toBeNull();
    // The level took the ring's places: the pick is its second entry (Codex), after the click that opened it was let go.
    chooseSlot(1, { keyboard: true });
    expect(radialStore.getState().ring).toBeNull();
    await new Promise((resolve) => requestAnimationFrame(resolve));
    // At the ring's press point: the agent takes the group's free cell nearest it.
    expect(addAgentToGroup).toHaveBeenCalledWith("g1", "codex", { x: 40, y: 60 });
  });

  it("says no agent was found first, greyed with where to install one", () => {
    found("shell", "custom");
    const lines = entries();
    expect(lines[0]).toMatchObject({ label: "No agent found", enabled: false });
    expect(lines.slice(1).map((line) => line.label)).toEqual(["Terminal"]);
    expect(lineOf(GROUP_ADD, ctx)?.opens).toBe(true);
  });
});

describe("a Fleet chip opens a level of Generic and the repo's fleet types", () => {
  it("opens Generic and the types of the repo, a pick starting that type where the ring was pressed", async () => {
    withTypes(2);
    expect(lineOf(CANVAS_FLEET, ctx)).toMatchObject({ opens: true, enabled: true });
    expect(entries(CANVAS_FLEET).map((line) => line.label)).toEqual(["Generic", "Type 1", "Type 2"]);
    // A type's line in the hub: its description, else what it holds.
    expect(entries(CANVAS_FLEET).map((line) => line.note)).toEqual(["Plans with you; agents work in lanes, a Manager merges", "Reviews the code", "No lanes or phases yet"]);
    open("canvas");
    chooseSlot(3, { keyboard: true });
    chooseSlot(2, { keyboard: true });
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(placeFleet).toHaveBeenCalledWith({ x: 40, y: 60 }, "t2");
  });

  it("starts Generic at once when the repo has no fleet type: one entry is no choice", async () => {
    withTypes(0);
    expect(lineOf(CANVAS_FLEET, ctx)).toMatchObject({ opens: false, enabled: true });
    open("canvas");
    chooseSlot(3, { keyboard: true });
    expect(radialStore.getState().ring).toBeNull();
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(placeFleet).toHaveBeenCalledWith({ x: 40, y: 60 }, undefined);
  });

  it("waits while the types are read: the chip opens, never starting Generic before the repo's types are known", () => {
    withTypes(0, "loading");
    expect(lineOf(CANVAS_FLEET, ctx)).toMatchObject({ opens: true, enabled: true });
    // A read that failed ends the wait: there are none to choose from.
    withTypes(0, "error");
    expect(lineOf(CANVAS_FLEET, ctx)?.opens).toBe(false);
  });

  it("starts Generic when a click came while the types were read and the repo has none: the first click is not lost", async () => {
    withTypes(0, "loading");
    // The read ends with nothing: the level the click asked for holds Generic alone, which is no choice.
    fleetTypesStore.setState({ load: vi.fn(async () => { withTypes(0, "ready"); return { types: [] }; }) } as never);
    open("canvas");
    chooseSlot(3, { at: { x: 250, y: 250 } });
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(placeFleet).toHaveBeenCalledWith({ x: 40, y: 60 }, undefined);
    expect(radialStore.getState().ring).toBeNull();
  });

  it("does not start Generic by a rest that came while the types were read: only a click or Enter chooses", async () => {
    withTypes(0, "loading");
    fleetTypesStore.setState({ load: vi.fn(async () => { withTypes(0, "ready"); return { types: [] }; }) } as never);
    open("canvas");
    openArc({ from: { slot: 3 }, rest: true });
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(placeFleet).not.toHaveBeenCalled();
  });

  it("is greyed with its reason, and opens no level, when no installed agent can carry a Fleet", () => {
    found();
    const line = lineOf(CANVAS_FLEET, ctx)!;
    expect(line.enabled).toBe(false);
    expect(line.reason).toMatch(/\S/);
    expect(arcOf(CANVAS_FLEET, ctx)).toBeNull();
  });

  it("pages when the repo has many types: nine types and Generic make two pages, More (4) leading to the second", () => {
    withTypes(9);
    open("canvas");
    chooseSlot(3, { keyboard: true });
    const arc = ring().arc!;
    expect(arc.slots).toHaveLength(10);
    expect(pagesOf(arc)).toBe(2);
    const view = levelView(arc);
    expect([view.count, lineAt(view, 7)?.label, lineAt(view, 0)?.label]).toEqual([8, "More (3)", "Generic"]);
  });

  it("links a new fleet of the picked type to the group from the group ring's Link fleet", async () => {
    withTypes(1);
    expect(entries(GROUP_LINK).map((line) => line.label)).toEqual(["Generic", "Type 1"]);
    open("group");
    chooseSlot(2, { keyboard: true });
    chooseSlot(1, { keyboard: true });
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(addFleetToGroup).toHaveBeenCalledWith("g1", "t1");
  });
});
