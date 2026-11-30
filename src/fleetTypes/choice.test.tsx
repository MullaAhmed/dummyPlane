// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { workspacesStore } from "@/store/workspaces";
import { fleetTypeIdFor, useFleetTypeChoices } from "./choice";
import { fleetTypesStore } from "./store";
import { GENERIC_SWITCHES, type FleetType } from "./types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const type = (id: string, name: string, description = ""): FleetType => ({
  id,
  name,
  description,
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

/** The settings the database holds, by key, and every key read. */
let db: Map<string, unknown>;
let reads: string[];
let readFails: boolean;

beforeEach(() => {
  db = new Map();
  reads = [];
  readFails = false;
  fleetTypesStore.setState({ byProject: {}, status: {} });
  workspacesStore.setState({ projectId: "p1", workspaces: [workspace("w1", "p1"), workspace("w2", "p2")], activeId: "w1", status: "ready" });
  mockIPC((cmd, args) => {
    const key = (args as { key?: string } | undefined)?.key ?? "";
    if (cmd === "get_setting") {
      reads.push(key);
      if (readFails) throw { kind: "db", message: "database is locked" };
      return db.get(key) ?? null;
    }
    return null;
  });
});

afterEach(() => {
  clearMocks();
  fleetTypesStore.setState({ byProject: {}, status: {} });
  workspacesStore.setState({ projectId: null, workspaces: [], activeId: null });
});

const audit = type("t-audit", "Design audit", "A rendered design audit");

describe("fleetTypeIdFor: the type a new fleet is stored with", () => {
  it("answers the id of a type the workspace's project has, reading the types first", async () => {
    db.set("fleetTypes.p1", { types: [audit] });
    expect(await fleetTypeIdFor("w1", "t-audit")).toBe("t-audit");
    expect(reads).toEqual(["fleetTypes.p1"]);
  });

  it("answers nothing for an id the project no longer has: never a dangling id", async () => {
    db.set("fleetTypes.p1", { types: [audit] });
    expect(await fleetTypeIdFor("w1", "t-deleted")).toBeUndefined();
  });

  it("answers nothing for a type of another project: a team preset saved elsewhere deploys Generic", async () => {
    db.set("fleetTypes.p1", { types: [audit] });
    db.set("fleetTypes.p2", { types: [type("t-other", "Bug sweep")] });
    expect(await fleetTypeIdFor("w2", "t-audit")).toBeUndefined();
    expect(await fleetTypeIdFor("w2", "t-other")).toBe("t-other");
  });

  it("answers nothing, and reads nothing, when there is no id to check", async () => {
    for (const id of [undefined, "", "  "]) expect(await fleetTypeIdFor("w1", id)).toBeUndefined();
    expect(reads).toEqual([]);
  });

  it("answers nothing when the workspace's project is unknown", async () => {
    expect(await fleetTypeIdFor("w-unknown", "t-audit")).toBeUndefined();
    expect(reads).toEqual([]);
  });

  it("answers nothing while the types cannot be read: an id the project cannot vouch for is not stored", async () => {
    db.set("fleetTypes.p1", { types: [audit] });
    readFails = true;
    expect(await fleetTypeIdFor("w1", "t-audit")).toBeUndefined();
    // The next try reads again.
    readFails = false;
    expect(await fleetTypeIdFor("w1", "t-audit")).toBe("t-audit");
  });
});

describe("useFleetTypeChoices: the types a person may pick", () => {
  let host: HTMLDivElement;
  let root: Root;
  const seen: (readonly FleetType[])[] = [];
  const Probe = () => {
    seen.push(useFleetTypeChoices());
    return null;
  };
  const names = () => (seen[seen.length - 1] ?? []).map((t) => t.name);

  beforeEach(() => {
    seen.length = 0;
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    document.body.replaceChildren();
  });

  it("offers none while they are not read, then the repo's types in its order, and reads them by itself", async () => {
    db.set("fleetTypes.p1", { types: [audit, type("t-bugs", "Bug sweep")] });
    await act(async () => root.render(<Probe />));
    await act(async () => undefined);
    expect(seen[0]).toEqual([]);
    expect(names()).toEqual(["Design audit", "Bug sweep"]);
  });

  it("offers none when the repo has none", async () => {
    await act(async () => root.render(<Probe />));
    await act(async () => undefined);
    expect(names()).toEqual([]);
  });

  it("offers none when the read failed", async () => {
    db.set("fleetTypes.p1", { types: [audit] });
    readFails = true;
    await act(async () => root.render(<Probe />));
    await act(async () => undefined);
    expect(names()).toEqual([]);
  });

  it("follows the shown workspace's project, the one a pick is checked against", async () => {
    db.set("fleetTypes.p1", { types: [audit] });
    db.set("fleetTypes.p2", { types: [type("t-other", "Bug sweep")] });
    await act(async () => root.render(<Probe />));
    await act(async () => undefined);
    expect(names()).toEqual(["Design audit"]);
    await act(async () => workspacesStore.setState({ activeId: "w2" }));
    await act(async () => undefined);
    expect(names()).toEqual(["Bug sweep"]);
  });

  it("keeps the same list between renders while nothing changed", async () => {
    db.set("fleetTypes.p1", { types: [audit] });
    await act(async () => root.render(<Probe />));
    await act(async () => undefined);
    await act(async () => root.render(<Probe />));
    expect(seen[seen.length - 1]).toBe(seen[seen.length - 2]);
  });
});
