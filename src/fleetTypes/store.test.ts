// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { createFleetTypesStore, FleetTypeError, type FleetTypeErrorCode } from "./store";
import type { FleetRole, FleetType } from "./types";
import { GENERIC_SWITCHES } from "./types";

/** The settings the database holds, by key, and every IPC call made, in order. */
let db: Map<string, unknown>;
let calls: { cmd: string; args: Record<string, unknown> }[];
/** Set to make `get_setting` fail, like a locked database. */
let readFails: boolean;

const called = (cmd: string) => calls.filter((c) => c.cmd === cmd).map((c) => c.args);

beforeEach(() => {
  db = new Map();
  calls = [];
  readFails = false;
  mockIPC((cmd, args) => {
    const a = (args ?? {}) as Record<string, unknown>;
    calls.push({ cmd, args: a });
    if (cmd === "get_setting") {
      if (readFails) throw { kind: "db", message: "database is locked" };
      return db.get(a.key as string) ?? null;
    }
    if (cmd === "set_setting") {
      db.set(a.key as string, a.value);
      return null;
    }
    // keep_setting: nothing of the old text to say.
    return null;
  });
});
afterEach(() => clearMocks());

/** The code (and subject) a change was refused with; undefined when it was not refused. */
async function refusal(change: Promise<unknown>): Promise<{ code: FleetTypeErrorCode; subject?: string } | undefined> {
  try {
    await change;
  } catch (error) {
    if (error instanceof FleetTypeError) return { code: error.code, subject: error.subject };
    throw error;
  }
  return undefined;
}

const saved = () => called("set_setting");
const names = (types: readonly FleetType[]) => types.map((t) => t.name);
const role = (name: string, patch: Partial<FleetRole> = {}): FleetRole => ({ name, description: "", presetId: null, level: null, maxAtOnce: null, isolation: "own", ...patch });

describe("storage is per project", () => {
  it("saves a project's types under its own key", async () => {
    const store = createFleetTypesStore();
    const audit = await store.getState().create("p1", { name: "Design audit" });
    expect(saved()).toEqual([{ key: "fleetTypes.p1", value: { types: [audit] } }]);
    // An empty type: no playbook, roster or phases, Generic's switches, its own isolation nowhere to say.
    expect(audit).toMatchObject({ name: "Design audit", description: "", playbook: "", roles: [], phases: [], switches: GENERIC_SWITCHES, maxActive: null, reportsFolder: "", scratchFolder: "", templateId: null });
    expect(audit.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("keeps another project's types apart: p2 reads its own key, and has none of p1's", async () => {
    const store = createFleetTypesStore();
    await store.getState().create("p1", { name: "Design audit" });
    calls.length = 0;
    await store.getState().load("p2");
    expect(called("get_setting")).toEqual([{ key: "fleetTypes.p2" }]);
    expect(store.getState().list("p2")).toEqual([]);
    expect(saved()).toEqual([]);
    await store.getState().create("p2", { name: "Bug sweep" });
    expect(saved().map((s) => s.key)).toEqual(["fleetTypes.p2"]);
    expect(names(store.getState().list("p1"))).toEqual(["Design audit"]);
    expect(names(store.getState().list("p2"))).toEqual(["Bug sweep"]);
  });

  it("keeps every change made in one go: none is computed from a state another replaced", async () => {
    const store = createFleetTypesStore();
    const [a, b] = await Promise.all([store.getState().create("p1", { name: "A" }), store.getState().create("p1", { name: "B" })]);
    await Promise.all([store.getState().update("p1", a.id, { description: "first" }), store.getState().update("p1", b.id, { playbook: "second" }), store.getState().duplicate("p1", a.id)]);
    expect(names(store.getState().list("p1"))).toEqual(["A", "A (2)", "B"]);
    expect(store.getState().get("p1", a.id)?.description).toBe("first");
    expect(store.getState().get("p1", b.id)?.playbook).toBe("second");
    expect(db.get("fleetTypes.p1")).toEqual(store.getState().byProject.p1);
  });

  it("gives a fresh store what the first one saved, whole", async () => {
    const roles = [role("Auditor", { presetId: "p9", level: "eleve", maxAtOnce: 2, isolation: "shared" })];
    await createFleetTypesStore()
      .getState()
      .create("p1", {
        name: "Design audit",
        description: "A rendered audit",
        playbook: "Harness first",
        roles,
        phases: [{ title: "Audit", goal: "Read it", roles: ["Auditor"], gate: "Which lenses?" }],
        switches: { budgets: "targets", planApproval: "phase" },
        maxActive: 6,
        reportsFolder: "docs/audits/{mission}",
        scratchFolder: "{tmp}/audit/{mission}",
        templateId: "design-audit",
      });
    const again = createFleetTypesStore();
    await again.getState().load("p1");
    expect(again.getState().list("p1")).toMatchObject([
      {
        name: "Design audit",
        description: "A rendered audit",
        playbook: "Harness first",
        roles,
        phases: [{ title: "Audit", goal: "Read it", roles: ["Auditor"], gate: "Which lenses?" }],
        switches: { budgets: "targets", planApproval: "phase" },
        maxActive: 6,
        reportsFolder: "docs/audits/{mission}",
        scratchFolder: "{tmp}/audit/{mission}",
        templateId: "design-audit",
      },
    ]);
  });
});

describe("load", () => {
  const valid = { id: "t1", name: "Design audit", description: "", playbook: "", roles: [], phases: [], switches: GENERIC_SWITCHES, maxActive: null, reportsFolder: "", scratchFolder: "", templateId: null };

  it("reads a saved value through readProjectFleetTypes", async () => {
    db.set("fleetTypes.p1", { types: [{ ...valid, name: " Design audit ", maxActive: 0 }] });
    const store = createFleetTypesStore();
    expect(await store.getState().load("p1")).toEqual({ types: [valid] });
    expect(store.getState().status.p1).toBe("ready");
    expect(store.getState().get("p1", "t1")?.name).toBe("Design audit");
    expect(store.getState().byName("p1", " DESIGN audit ")?.id).toBe("t1");
    expect(called("keep_setting")).toEqual([]);
  });

  it("keeps a value one bad type was left out of aside, before anything is saved", async () => {
    db.set("fleetTypes.p1", { types: [valid, { id: "bad" }, { ...valid, id: "t2", name: "Generic" }] });
    const store = createFleetTypesStore();
    await store.getState().load("p1");
    expect(store.getState().list("p1").map((t) => t.id)).toEqual(["t1"]);
    await store.getState().create("p1", { name: "Bug sweep" });
    expect(calls.map((c) => c.cmd).filter((cmd) => cmd !== "get_setting")).toEqual(["keep_setting", "set_setting"]);
    expect(called("keep_setting")).toEqual([{ key: "fleetTypes.p1" }]);
  });

  it("keeps a value that is no fleet types at all aside too, and starts empty", async () => {
    db.set("fleetTypes.p1", "not types");
    const store = createFleetTypesStore();
    expect(await store.getState().load("p1")).toEqual({ types: [] });
    expect(called("keep_setting")).toEqual([{ key: "fleetTypes.p1" }]);
  });

  it("reads a project once, whether its loads come together or one after the other", async () => {
    const store = createFleetTypesStore();
    const [a, b] = await Promise.all([store.getState().load("p1"), store.getState().load("p1")]);
    expect(a).toBe(b);
    await store.getState().load("p1");
    expect(called("get_setting")).toEqual([{ key: "fleetTypes.p1" }]);
  });

  it("tries a read that failed again at the next call, and changes nothing before one has read", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    readFails = true;
    const store = createFleetTypesStore();
    expect(await store.getState().load("p1")).toEqual({ types: [] });
    expect(store.getState().status.p1).toBe("error");
    // A change made over types that were not read would overwrite what is saved.
    expect(await refusal(store.getState().create("p1", { name: "Design audit" }))).toEqual({ code: "notRead", subject: undefined });
    expect(saved()).toEqual([]);
    readFails = false;
    db.set("fleetTypes.p1", { types: [valid] });
    await store.getState().load("p1");
    expect(store.getState().status.p1).toBe("ready");
    expect(names(store.getState().list("p1"))).toEqual(["Design audit"]);
    warn.mockRestore();
  });
});

describe("what a change refuses", () => {
  it("refuses a blank name", async () => {
    const store = createFleetTypesStore();
    expect(await refusal(store.getState().create("p1", { name: "   " }))).toEqual({ code: "blankName", subject: undefined });
    const audit = await store.getState().create("p1", { name: "Design audit" });
    expect(await refusal(store.getState().update("p1", audit.id, { name: " " }))).toEqual({ code: "blankName", subject: undefined });
  });

  it('refuses the reserved name "Generic", whatever its case, on a create, a rename and a duplicate', async () => {
    const store = createFleetTypesStore();
    expect(await refusal(store.getState().create("p1", { name: "Generic" }))).toEqual({ code: "reservedName", subject: "Generic" });
    expect(await refusal(store.getState().create("p1", { name: " generic " }))).toEqual({ code: "reservedName", subject: "generic" });
    const audit = await store.getState().create("p1", { name: "Design audit" });
    expect(await refusal(store.getState().update("p1", audit.id, { name: "GENERIC" }))).toMatchObject({ code: "reservedName" });
    expect(names(store.getState().list("p1"))).toEqual(["Design audit"]);
  });

  it("refuses a name another type has, whatever its case, but lets a type change its own case", async () => {
    const store = createFleetTypesStore();
    const audit = await store.getState().create("p1", { name: "Design audit" });
    const bugs = await store.getState().create("p1", { name: "Bug sweep" });
    expect(await refusal(store.getState().create("p1", { name: "  DESIGN AUDIT " }))).toEqual({ code: "nameTaken", subject: "DESIGN AUDIT" });
    expect(await refusal(store.getState().update("p1", bugs.id, { name: "design audit" }))).toMatchObject({ code: "nameTaken" });
    expect(store.getState().get("p1", bugs.id)?.name).toBe("Bug sweep");
    expect((await store.getState().update("p1", audit.id, { name: "DESIGN AUDIT" })).name).toBe("DESIGN AUDIT");
    // Taken in its own project only.
    await store.getState().create("p2", { name: "Design audit" });
  });

  it("refuses a role with no name, a name over the limit, or one the roster has, whatever its case", async () => {
    const store = createFleetTypesStore();
    expect(await refusal(store.getState().create("p1", { name: "T", roles: [role("  ")] }))).toEqual({ code: "blankRole", subject: undefined });
    expect(await refusal(store.getState().create("p1", { name: "T", roles: [role("x".repeat(41))] }))).toMatchObject({ code: "roleTooLong" });
    expect(await refusal(store.getState().create("p1", { name: "T", roles: [role("Auditor"), role(" auditor ")] }))).toEqual({ code: "roleTwice", subject: "auditor" });
    expect(await refusal(store.getState().create("p1", { name: "T", roles: [role("x".repeat(40))] }))).toBeUndefined();
  });

  it("refuses a phase with no title or a title the flow has, and one that names a role the roster lacks", async () => {
    const store = createFleetTypesStore();
    const phase = (title: string, roles: string[] = []) => ({ title, goal: "", roles, gate: "" });
    const roles = [role("Auditor")];
    expect(await refusal(store.getState().create("p1", { name: "T", roles, phases: [phase(" ")] }))).toEqual({ code: "blankPhase", subject: undefined });
    expect(await refusal(store.getState().create("p1", { name: "T", roles, phases: [phase("Audit"), phase("audit")] }))).toEqual({ code: "phaseTwice", subject: "audit" });
    expect(await refusal(store.getState().create("p1", { name: "T", roles, phases: [phase("Audit", ["Ghost"])] }))).toEqual({ code: "unknownRole", subject: "Audit: Ghost" });
    expect(await refusal(store.getState().create("p1", { name: "T", roles, phases: [phase("Audit", ["AUDITOR"])] }))).toBeUndefined();
  });

  it("refuses a cap that is not a whole number of one or more, on a role and on the type", async () => {
    const store = createFleetTypesStore();
    for (const bad of [0, -1, 1.5, NaN]) {
      expect(await refusal(store.getState().create("p1", { name: "T", roles: [role("Auditor", { maxAtOnce: bad })] })), `role ${bad}`).toEqual({ code: "badCount", subject: "Auditor" });
      expect(await refusal(store.getState().create("p1", { name: "T", maxActive: bad })), `type ${bad}`).toEqual({ code: "badCount", subject: undefined });
    }
    expect(await refusal(store.getState().create("p1", { name: "T", maxActive: 1, roles: [role("Auditor", { maxAtOnce: 1 })] }))).toBeUndefined();
  });

  it("refuses a scratch folder that is not a full path, climbs out with .., or is not {tmp}-based, on a create and an update", async () => {
    const store = createFleetTypesStore();
    const audit = await store.getState().create("p1", { name: "Design audit" });
    for (const bad of ["scratch/x", "x", "C:x", "{mission}"]) {
      expect(await refusal(store.getState().create("p1", { name: "T", scratchFolder: bad })), `create ${bad}`).toEqual({ code: "scratchRelative", subject: bad });
      expect(await refusal(store.getState().update("p1", audit.id, { scratchFolder: bad })), `update ${bad}`).toEqual({ code: "scratchRelative", subject: bad });
    }
    for (const bad of ["{tmp}/../x", "C:/a/../b", "/var/../etc"]) {
      expect(await refusal(store.getState().create("p1", { name: "T", scratchFolder: bad })), `create ${bad}`).toEqual({ code: "scratchClimbs", subject: bad });
      expect(await refusal(store.getState().update("p1", audit.id, { scratchFolder: bad })), `update ${bad}`).toEqual({ code: "scratchClimbs", subject: bad });
    }
    expect(store.getState().get("p1", audit.id)?.scratchFolder).toBe("");
  });

  it("says the code scratchInRepo for no value of its own: the store does not know the repo's folder, the editor does", async () => {
    const store = createFleetTypesStore();
    expect(await refusal(store.getState().create("p1", { name: "T", scratchFolder: "C:/code/app/scratch" }))).toBeUndefined();
  });

  it("takes a scratch folder that is empty, {tmp}-based or a full path, saved trimmed", async () => {
    const store = createFleetTypesStore();
    const audit = await store.getState().create("p1", { name: "Design audit", scratchFolder: "  {tmp}/design-audit/{mission} " });
    expect(audit.scratchFolder).toBe("{tmp}/design-audit/{mission}");
    expect((await store.getState().update("p1", audit.id, { scratchFolder: "D:\\scratch\\{mission}" })).scratchFolder).toBe("D:\\scratch\\{mission}");
    expect((await store.getState().update("p1", audit.id, { scratchFolder: "\\\\server\\share" })).scratchFolder).toBe("\\\\server\\share");
    expect((await store.getState().update("p1", audit.id, { scratchFolder: "/var/scratch" })).scratchFolder).toBe("/var/scratch");
    expect((await store.getState().update("p1", audit.id, { scratchFolder: "" })).scratchFolder).toBe("");
    expect(db.get("fleetTypes.p1")).toEqual(store.getState().byProject.p1);
  });

  it("changes nothing when it refuses: the store and what is saved stay as they were", async () => {
    const store = createFleetTypesStore();
    const audit = await store.getState().create("p1", { name: "Design audit" });
    const before = saved().length;
    expect(await refusal(store.getState().update("p1", audit.id, { name: "Generic" }))).toBeDefined();
    expect(saved()).toHaveLength(before);
    expect(store.getState().get("p1", audit.id)?.name).toBe("Design audit");
  });

  it("refuses a type that is gone: a change to it, a copy of it, its removal", async () => {
    const store = createFleetTypesStore();
    expect(await refusal(store.getState().update("p1", "ghost", { name: "X" }))).toEqual({ code: "notFound", subject: "ghost" });
    expect(await refusal(store.getState().duplicate("p1", "ghost"))).toMatchObject({ code: "notFound" });
    expect(await refusal(store.getState().remove("p1", "ghost"))).toMatchObject({ code: "notFound" });
  });
});

describe("update", () => {
  it("merges a patch into the type and keeps its id, its place and what the patch does not name", async () => {
    const store = createFleetTypesStore();
    const a = await store.getState().create("p1", { name: "A", playbook: "keep me" });
    await store.getState().create("p1", { name: "B" });
    const next = await store.getState().update("p1", a.id, { description: "new", switches: { budgets: "targets", planApproval: "phase" } });
    expect(next).toMatchObject({ id: a.id, name: "A", description: "new", playbook: "keep me", switches: { budgets: "targets", planApproval: "phase" } });
    expect(names(store.getState().list("p1"))).toEqual(["A", "B"]);
    expect(db.get("fleetTypes.p1")).toEqual(store.getState().byProject.p1);
  });

  it("trims the name it saves", async () => {
    const store = createFleetTypesStore();
    const a = await store.getState().create("p1", { name: "A" });
    expect((await store.getState().update("p1", a.id, { name: "  Audit  " })).name).toBe("Audit");
  });

  it("saves a roster and phases changed together", async () => {
    const store = createFleetTypesStore();
    const a = await store.getState().create("p1", { name: "A", roles: [role("Auditor")], phases: [{ title: "Audit", goal: "", roles: ["Auditor"], gate: "" }] });
    const next = await store.getState().update("p1", a.id, { roles: [role("Reviewer")], phases: [{ title: "Audit", goal: "", roles: ["Reviewer"], gate: "" }] });
    expect(next.roles.map((r) => r.name)).toEqual(["Reviewer"]);
    expect(next.phases[0].roles).toEqual(["Reviewer"]);
  });
});

describe("duplicate", () => {
  it('copies a type under "Name (2)" right after it, with its own id, and the copy does not share its lists', async () => {
    const store = createFleetTypesStore();
    const a = await store.getState().create("p1", { name: "A", roles: [role("Auditor")], templateId: "design-audit" });
    await store.getState().create("p1", { name: "B" });
    const copy = await store.getState().duplicate("p1", a.id);
    expect(names(store.getState().list("p1"))).toEqual(["A", "A (2)", "B"]);
    expect(copy.id).not.toBe(a.id);
    expect(copy).toMatchObject({ name: "A (2)", roles: [role("Auditor")], templateId: "design-audit" });
    expect(copy.roles).not.toBe(a.roles);
    expect((await store.getState().duplicate("p1", a.id)).name).toBe("A (3)");
    expect(db.get("fleetTypes.p1")).toEqual(store.getState().byProject.p1);
  });
});

describe("remove", () => {
  it("removes the type and saves the rest", async () => {
    const store = createFleetTypesStore();
    const a = await store.getState().create("p1", { name: "A" });
    const b = await store.getState().create("p1", { name: "B" });
    await store.getState().remove("p1", a.id);
    expect(store.getState().list("p1").map((t) => t.id)).toEqual([b.id]);
    expect((db.get("fleetTypes.p1") as { types: FleetType[] }).types.map((t) => t.id)).toEqual([b.id]);
    expect(store.getState().get("p1", a.id)).toBeUndefined();
  });
});
