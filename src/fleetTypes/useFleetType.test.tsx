// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { nodesStore } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import { fleetTypesStore } from "./store";
import { GENERIC_SWITCHES, type FleetType } from "./types";
import { useFleetType, type FleetTypeOfNode } from "./useFleetType";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const audit: FleetType = {
  id: "t-audit",
  name: "Design audit",
  description: "A rendered design audit",
  playbook: "",
  roles: [],
  phases: [],
  switches: { ...GENERIC_SWITCHES },
  maxActive: null,
  reportsFolder: "",
  scratchFolder: "",
  templateId: null,
};

let db: Map<string, unknown>;
let readFails: boolean;
let host: HTMLDivElement;
let root: Root;
const seen: FleetTypeOfNode[] = [];
const Probe = ({ id }: { id: string }) => {
  seen.push(useFleetType(id));
  return null;
};
const last = () => seen[seen.length - 1];

/** A fleet node of workspace w1, with the given type id (none: Generic). */
const fleetNode = (id: string, fleetTypeId?: string) =>
  nodesStore.setState((s) => ({
    nodes: { ...s.nodes, [id]: { workspaceId: "w1", kind: "fleet", payload: { name: "Fleet", ...(fleetTypeId ? { fleetTypeId } : {}) } } as never },
  }));

beforeEach(() => {
  db = new Map([["fleetTypes.p1", { types: [audit] }]]);
  readFails = false;
  seen.length = 0;
  fleetTypesStore.setState({ byProject: {}, status: {} });
  nodesStore.setState({ nodes: {} });
  workspacesStore.setState({
    projectId: "p1",
    workspaces: [{ id: "w1", projectId: "p1", name: "w1", position: 0, pantheon: null, kind: "canvas", folder: null }],
    activeId: "w1",
    status: "ready",
  });
  mockIPC((cmd, args) => {
    if (cmd !== "get_setting") return null;
    if (readFails) throw { kind: "db", message: "database is locked" };
    return db.get((args as { key: string }).key) ?? null;
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  clearMocks();
  document.body.replaceChildren();
  fleetTypesStore.setState({ byProject: {}, status: {} });
  nodesStore.setState({ nodes: {} });
  workspacesStore.setState({ projectId: null, workspaces: [], activeId: null });
});

const show = async (id: string) => {
  await act(async () => root.render(<Probe id={id} />));
  await act(async () => undefined);
};

it("is Generic for a fleet with no type, and reads nothing for it", async () => {
  fleetNode("chef");
  await show("chef");
  expect(last()).toEqual({ generic: true, deleted: false });
  expect(fleetTypesStore.getState().status).toEqual({});
});

it("finds the type a fleet names, once the project's types are read", async () => {
  fleetNode("chef", "t-audit");
  await show("chef");
  expect(last()).toEqual({ type: audit, generic: false, deleted: false });
});

it("tells a deleted type: the fleet names one the project, once read, no longer has", async () => {
  fleetNode("chef", "t-gone");
  await show("chef");
  expect(last()).toEqual({ generic: false, deleted: true });
});

it("is neither Generic nor deleted while the types are not read yet", async () => {
  fleetNode("chef", "t-audit");
  await act(async () => root.render(<Probe id="chef" />));
  expect(seen[0]).toEqual({ generic: false, deleted: false });
  expect(seen[0]?.type).toBeUndefined();
  await act(async () => undefined);
  expect(last()?.type).toEqual(audit);
});

it("does not call a type deleted when the types could not be read", async () => {
  fleetNode("chef", "t-audit");
  readFails = true;
  await show("chef");
  expect(last()).toEqual({ generic: false, deleted: false });
});

it("follows the type when it is deleted in Settings", async () => {
  fleetNode("chef", "t-audit");
  await show("chef");
  expect(last()?.type?.name).toBe("Design audit");
  await act(async () => fleetTypesStore.setState({ byProject: { p1: { types: [] } } }));
  expect(last()).toEqual({ generic: false, deleted: true });
});

it("is Generic for a node that is not a fleet, or unknown", async () => {
  await show("nobody");
  expect(last()).toEqual({ generic: true, deleted: false });
});

it("keeps the same object between renders while nothing it holds changed", async () => {
  fleetNode("chef", "t-audit");
  await show("chef");
  await act(async () => root.render(<Probe id="chef" />));
  expect(seen[seen.length - 1]).toBe(seen[seen.length - 2]);
});
