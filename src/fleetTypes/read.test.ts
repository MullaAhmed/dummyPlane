import { describe, expect, it } from "vitest";
import { isGenericName, MAX_ROLE_NAME, readFleetPhase, readFleetRole, readFleetSwitches, readFleetType, readProjectFleetTypes, sameName, scratchFolderRefusal } from "./read";
import { GENERIC_SWITCHES, type FleetType } from "./types";

const role = (patch: Record<string, unknown> = {}) => ({ name: "Auditor", description: "Reads the code", presetId: "p1", level: "eleve", maxAtOnce: 2, isolation: "shared", ...patch });
const type = (patch: Record<string, unknown> = {}) => ({
  id: "t1",
  name: "Design audit",
  description: "A rendered audit",
  playbook: "Harness, then capture",
  roles: [role()],
  phases: [{ title: "Audit", goal: "Read it", roles: ["Auditor"], gate: "Which lenses?" }],
  switches: { budgets: "targets", planApproval: "phase" },
  maxActive: 6,
  reportsFolder: "docs/audits/{mission}",
  scratchFolder: "{tmp}/audit/{mission}",
  templateId: "design-audit",
  ...patch,
});

describe("names", () => {
  it("compares whatever the case and the spaces around", () => {
    expect(sameName(" Design Audit ", "design audit")).toBe(true);
    expect(sameName("Audit", "Audits")).toBe(false);
  });

  it("reserves Generic in any case", () => {
    expect(isGenericName("generic")).toBe(true);
    expect(isGenericName("  GENERIC ")).toBe(true);
    expect(isGenericName("Generic audit")).toBe(false);
  });
});

describe("readFleetRole", () => {
  it("reads a full role, the level as the router's internal value", () => {
    expect(readFleetRole(role())).toEqual({ name: "Auditor", description: "Reads the code", presetId: "p1", level: "eleve", maxAtOnce: 2, isolation: "shared" });
  });

  it("gives a bare role its defaults: no preset, no level, no cap, its own worktree", () => {
    expect(readFleetRole({ name: " Scout " })).toEqual({ name: "Scout", description: "", presetId: null, level: null, maxAtOnce: null, isolation: "own" });
  });

  it("reads the level with the router's reader: accents and case aside, an unknown one is none", () => {
    expect(readFleetRole(role({ level: "ÉLEVE" }))?.level).toBe("eleve");
    expect(readFleetRole(role({ level: "high" }))?.level).toBeNull();
    expect(readFleetRole(role({ level: 3 }))?.level).toBeNull();
  });

  it("keeps a cap that is a whole number of one or more, and no other", () => {
    expect(readFleetRole(role({ maxAtOnce: 1 }))?.maxAtOnce).toBe(1);
    for (const bad of [0, -2, 1.5, "2", NaN, null]) expect(readFleetRole(role({ maxAtOnce: bad }))?.maxAtOnce, String(bad)).toBeNull();
  });

  it("takes an isolation it does not know as its own", () => {
    expect(readFleetRole(role({ isolation: "none" }))?.isolation).toBe("own");
    expect(readFleetRole(role({ isolation: undefined }))?.isolation).toBe("own");
  });

  it("cuts a name over the limit, and drops a role with no name or no object", () => {
    expect(readFleetRole({ name: "x".repeat(60) })?.name).toBe("x".repeat(MAX_ROLE_NAME));
    expect(readFleetRole({ name: "   " })).toBeUndefined();
    expect(readFleetRole({ name: 4 })).toBeUndefined();
    expect(readFleetRole("Auditor")).toBeUndefined();
    expect(readFleetRole(null)).toBeUndefined();
  });

  it("drops a blank preset id", () => {
    expect(readFleetRole(role({ presetId: "  " }))?.presetId).toBeNull();
    expect(readFleetRole(role({ presetId: 7 }))?.presetId).toBeNull();
  });
});

describe("readFleetPhase", () => {
  const roster = ["Harness engineer", "Auditor"];

  it("reads a phase, keeping the roster's roles in the order given, once each, in the roster's case", () => {
    expect(readFleetPhase({ title: " Capture ", goal: " Shoot ", roles: ["auditor", "Harness engineer", "AUDITOR"], gate: " Is this your app? " }, roster)).toEqual({
      title: "Capture",
      goal: "Shoot",
      roles: ["Auditor", "Harness engineer"],
      gate: "Is this your app?",
    });
  });

  it("drops a role the roster does not have, and what is not a name", () => {
    expect(readFleetPhase({ title: "Audit", roles: ["Auditor", "Ghost", 4, null] }, roster)?.roles).toEqual(["Auditor"]);
    expect(readFleetPhase({ title: "Audit", roles: "Auditor" }, roster)?.roles).toEqual([]);
  });

  it("defaults the goal and the gate to none, and refuses a phase with no title", () => {
    expect(readFleetPhase({ title: "Audit" }, roster)).toEqual({ title: "Audit", goal: "", roles: [], gate: "" });
    expect(readFleetPhase({ title: "  " }, roster)).toBeUndefined();
    expect(readFleetPhase(7, roster)).toBeUndefined();
  });
});

describe("readFleetSwitches", () => {
  it("reads each switch on its own, the others Generic's", () => {
    expect(readFleetSwitches({ budgets: "targets" })).toEqual({ budgets: "targets", planApproval: "whole" });
    expect(readFleetSwitches({ planApproval: "phase" })).toEqual({ budgets: "enforced", planApproval: "phase" });
  });

  it("is Generic's when nothing, or nothing known, is stored", () => {
    for (const raw of [undefined, null, "targets", [], { budgets: "off", planApproval: 1 }]) expect(readFleetSwitches(raw)).toEqual(GENERIC_SWITCHES);
  });
});

describe("readFleetType", () => {
  it("reads a full type back as it was stored", () => {
    const read = readFleetType(type());
    expect(read).toEqual({
      id: "t1",
      name: "Design audit",
      description: "A rendered audit",
      playbook: "Harness, then capture",
      roles: [{ name: "Auditor", description: "Reads the code", presetId: "p1", level: "eleve", maxAtOnce: 2, isolation: "shared" }],
      phases: [{ title: "Audit", goal: "Read it", roles: ["Auditor"], gate: "Which lenses?" }],
      switches: { budgets: "targets", planApproval: "phase" },
      maxActive: 6,
      reportsFolder: "docs/audits/{mission}",
      scratchFolder: "{tmp}/audit/{mission}",
      templateId: "design-audit",
    } satisfies FleetType);
  });

  it("gives a bare type its defaults: Generic's switches, its own isolation, nothing else set", () => {
    expect(readFleetType({ id: "t2", name: "Bare" })).toEqual({
      id: "t2",
      name: "Bare",
      description: "",
      playbook: "",
      roles: [],
      phases: [],
      switches: GENERIC_SWITCHES,
      maxActive: null,
      reportsFolder: "",
      scratchFolder: "",
      templateId: null,
    });
  });

  it("keeps the scratch folder trimmed, and reads none (a type saved before it, a non-text) as empty", () => {
    expect(readFleetType(type({ scratchFolder: "  {tmp}/audit/{mission} " }))?.scratchFolder).toBe("{tmp}/audit/{mission}");
    expect(readFleetType(type({ scratchFolder: "D:/scratch/x" }))?.scratchFolder).toBe("D:/scratch/x");
    expect(readFleetType(type({ scratchFolder: undefined }))?.scratchFolder).toBe("");
    expect(readFleetType(type({ scratchFolder: 4 }))?.scratchFolder).toBe("");
    expect(readFleetType({ id: "t2", name: "Bare" })?.scratchFolder).toBe("");
  });

  it("refuses what has no id, no name, or is not an object", () => {
    expect(readFleetType(type({ id: " " }))).toBeUndefined();
    expect(readFleetType(type({ id: 4 }))).toBeUndefined();
    expect(readFleetType(type({ name: "  " }))).toBeUndefined();
    expect(readFleetType("Design audit")).toBeUndefined();
    expect(readFleetType(null)).toBeUndefined();
  });

  it('refuses the reserved name "Generic", whatever its case', () => {
    expect(readFleetType(type({ name: "Generic" }))).toBeUndefined();
    expect(readFleetType(type({ name: " generic " }))).toBeUndefined();
    expect(readFleetType(type({ name: "Generic audit" }))?.name).toBe("Generic audit");
  });

  it("drops a role that does not read, and the later one of two sharing a name, whatever the case", () => {
    const read = readFleetType(type({ roles: [role({ name: "Auditor" }), role({ name: " auditor ", description: "again" }), { description: "nameless" }, "Scout", role({ name: "Scout" })] }));
    expect(read?.roles.map((r) => r.name)).toEqual(["Auditor", "Scout"]);
    expect(read?.roles[0].description).toBe("Reads the code");
  });

  it("drops a phase with no title or a title taken, and takes a role the roster lost out of the phases", () => {
    const read = readFleetType(
      type({
        roles: [role({ name: "Auditor" })],
        phases: [
          { title: "Audit", roles: ["Auditor", "Ghost"] },
          { title: "audit", goal: "twice" },
          { goal: "untitled" },
          { title: "Summary", roles: [] },
        ],
      }),
    );
    expect(read?.phases.map((p) => p.title)).toEqual(["Audit", "Summary"]);
    expect(read?.phases[0].roles).toEqual(["Auditor"]);
  });

  it("keeps no phase role when the type has no roster, and no cap that is not a whole number", () => {
    const read = readFleetType(type({ roles: undefined, maxActive: 0 }));
    expect(read?.roles).toEqual([]);
    expect(read?.phases[0].roles).toEqual([]);
    expect(read?.maxActive).toBeNull();
    expect(readFleetType(type({ maxActive: 2.5 }))?.maxActive).toBeNull();
  });

  it("takes anything that is not a list as none", () => {
    const read = readFleetType(type({ roles: "Auditor", phases: { title: "Audit" } }));
    expect(read?.roles).toEqual([]);
    expect(read?.phases).toEqual([]);
  });
});

describe("readProjectFleetTypes", () => {
  it("reads nothing as no types, left out nothing", () => {
    expect(readProjectFleetTypes(null)).toEqual({ value: { types: [] }, leftOut: "none" });
    expect(readProjectFleetTypes(undefined)).toEqual({ value: { types: [] }, leftOut: "none" });
  });

  it("says all of a value that is not fleet types was left out", () => {
    for (const raw of ["types", 4, [], { types: "x" }, {}]) expect(readProjectFleetTypes(raw), JSON.stringify(raw)).toEqual({ value: { types: [] }, leftOut: "all" });
  });

  it("keeps the types in their order, none left out", () => {
    const read = readProjectFleetTypes({ types: [type(), type({ id: "t2", name: "Bug sweep" })] });
    expect(read.value.types.map((t) => t.name)).toEqual(["Design audit", "Bug sweep"]);
    expect(read.leftOut).toBe("none");
  });

  it("leaves out a type that does not read, one that repeats an id or a name, and the reserved name, and says some were", () => {
    const read = readProjectFleetTypes({
      types: [type(), type({ name: "Other" }), type({ id: "t2", name: "DESIGN AUDIT" }), type({ id: "t3", name: "Generic" }), { id: "t4" }, type({ id: "t5", name: "Bug sweep" })],
    });
    expect(read.value.types.map((t) => t.id)).toEqual(["t1", "t5"]);
    expect(read.leftOut).toBe("some");
  });

  it("says all were left out when none read", () => {
    expect(readProjectFleetTypes({ types: [{ id: "t1" }, "x"] })).toEqual({ value: { types: [] }, leftOut: "all" });
  });

  it("is idempotent: a type read and read again is the same", () => {
    const first = readProjectFleetTypes({ types: [type()] }).value;
    expect(readProjectFleetTypes(first).value).toEqual(first);
  });
});

describe("scratchFolderRefusal", () => {
  const REPO = "C:\\code\\app";
  it.each([
    ["", null],
    ["   ", null],
    ["{tmp}", null],
    ["{tmp}/", null],
    ["{tmp}\\design-audit", null],
    ["{tmp}/x/{mission}", null],
    ["{tmp}/../x", "scratchClimbs"],
    ["{tmp}\\x\\..\\y", "scratchClimbs"],
    ["{tmpx}/y", "scratchRelative"],
    ["{mission}/x", "scratchRelative"],
    ["C:\\x", null],
    ["C:/x/{mission}", null],
    ["c:\\scratch\\{mission}", null],
    ["\\\\server\\share\\x", null],
    ["//server/share/x", null],
    ["/var/x", null],
    ["x/y", "scratchRelative"],
    ["./x", "scratchRelative"],
    ["C:x", "scratchRelative"],
    ["\\x", "scratchRelative"],
    ["..\\x", "scratchRelative"],
    ["D:/scratch/../../x", "scratchClimbs"],
    ["/var/../etc", "scratchClimbs"],
    ["D:/a..b/c", null],
  ])("answers %j with %s", (value, expected) => {
    expect(scratchFolderRefusal(value)).toBe(expected);
  });

  it("trims the value before it judges it", () => {
    expect(scratchFolderRefusal("  D:/x  ")).toBeNull();
    expect(scratchFolderRefusal("  x/y  ")).toBe("scratchRelative");
  });

  it("refuses a folder that is the repo or inside it, whatever the case and the slashes", () => {
    expect(scratchFolderRefusal("C:\\code\\app", REPO)).toBe("scratchInRepo");
    expect(scratchFolderRefusal("C:\\code\\app\\", REPO)).toBe("scratchInRepo");
    expect(scratchFolderRefusal("c:/CODE/App/scratch/{mission}", REPO)).toBe("scratchInRepo");
    expect(scratchFolderRefusal("C:/code/app/", "C:/code/app/")).toBe("scratchInRepo");
    expect(scratchFolderRefusal("/home/me/app/tmp", "/home/me/app")).toBe("scratchInRepo");
  });

  it("lets a sibling of the repo, or the repo's parent, stand", () => {
    expect(scratchFolderRefusal("C:\\code\\app2", REPO)).toBeNull();
    expect(scratchFolderRefusal("C:\\code\\app-scratch\\{mission}", REPO)).toBeNull();
    expect(scratchFolderRefusal("C:\\code", REPO)).toBeNull();
    expect(scratchFolderRefusal("D:\\code\\app", REPO)).toBeNull();
  });

  it("never judges a {tmp} folder against the repo, and says what is wrong first when two things are", () => {
    expect(scratchFolderRefusal("{tmp}/app", "{tmp}/app")).toBeNull();
    expect(scratchFolderRefusal("x/y", "x/y")).toBe("scratchRelative");
    expect(scratchFolderRefusal("C:/code/app/../app/x", REPO)).toBe("scratchClimbs");
  });

  it("judges only the shape when the repo is unknown or blank", () => {
    expect(scratchFolderRefusal("C:/code/app/x", undefined)).toBeNull();
    expect(scratchFolderRefusal("C:/code/app/x", "  ")).toBeNull();
  });
});
