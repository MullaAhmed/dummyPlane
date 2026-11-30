import { describe, expect, it } from "vitest";
import { MAX_ROLE_NAME } from "./read";
import { addedPhase, addedRole, changeRole, freePhaseTitle, freeRoleName, freeTypeName, moved, phaseRoles, removeRole } from "./rosterEdit";
import type { FleetPhase, FleetRole, FleetType } from "./types";

const role = (name: string, patch: Partial<FleetRole> = {}): FleetRole => ({ name, description: "", presetId: null, level: null, maxAtOnce: null, isolation: "own", ...patch });
const phase = (title: string, roles: string[] = []): FleetPhase => ({ title, goal: "", roles, gate: "" });
const type = (name: string): FleetType => ({
  id: name,
  name,
  description: "",
  playbook: "",
  roles: [],
  phases: [],
  switches: { budgets: "enforced", planApproval: "whole" },
  maxActive: null,
  reportsFolder: "",
  scratchFolder: "",
  templateId: null,
});

describe("free names", () => {
  it("keeps a name nobody has, and counts from (2) otherwise, whatever the case", () => {
    expect(freeTypeName("Design audit", [])).toBe("Design audit");
    expect(freeTypeName("Design audit", [type("design AUDIT")])).toBe("Design audit (2)");
    expect(freeTypeName("Design audit", [type("Design audit"), type("Design audit (2)")])).toBe("Design audit (3)");
  });

  it('never lands on the reserved "Generic": a free name is made from it with its counter', () => {
    expect(freeTypeName("Generic", [])).toBe("Generic (2)");
    expect(freeTypeName(" generic ", [type("generic (2)")])).toBe("generic (3)");
  });

  it("names a new role and a new phase the same way", () => {
    expect(freeRoleName("New role", [])).toBe("New role");
    expect(freeRoleName("New role", [role("New role"), role("new role (2)")])).toBe("New role (3)");
    expect(freePhaseTitle("New phase", [phase("New phase")])).toBe("New phase (2)");
  });

  it("keeps a role's name within the limit, cutting the base before its counter", () => {
    const long = "x".repeat(MAX_ROLE_NAME);
    const free = freeRoleName(long, [role(long)]);
    expect(free).toBe(`${"x".repeat(MAX_ROLE_NAME - 4)} (2)`);
    expect(free.length).toBe(MAX_ROLE_NAME);
  });
});

describe("moved", () => {
  it("moves an item up or down by one place", () => {
    expect(moved(["a", "b", "c"], 1, -1)).toEqual(["b", "a", "c"]);
    expect(moved(["a", "b", "c"], 1, 1)).toEqual(["a", "c", "b"]);
  });

  it("leaves the list as it was at either end, or out of range, and never changes the list it was given", () => {
    const list = ["a", "b"];
    expect(moved(list, 0, -1)).toEqual(["a", "b"]);
    expect(moved(list, 1, 1)).toEqual(["a", "b"]);
    expect(moved(list, 5, -1)).toEqual(["a", "b"]);
    expect(moved(list, 0, 1)).toEqual(["b", "a"]);
    expect(list).toEqual(["a", "b"]);
  });
});

describe("changeRole", () => {
  const base = { roles: [role("Auditor"), role("Scout")], phases: [phase("Audit", ["Auditor", "Scout"]), phase("Summary", ["Scout"])] };

  it("changes what is given of one role, the phases as they were", () => {
    const patch = changeRole(base, 0, { level: "eleve", maxAtOnce: 2 });
    expect(patch.roles[0]).toEqual(role("Auditor", { level: "eleve", maxAtOnce: 2 }));
    expect(patch.roles[1]).toEqual(role("Scout"));
    expect(patch.phases).toBe(base.phases);
  });

  it("renames the role in every phase that names it, and in no other", () => {
    const patch = changeRole(base, 1, { name: "Explorer" });
    expect(patch.roles.map((r) => r.name)).toEqual(["Auditor", "Explorer"]);
    expect(patch.phases.map((p) => p.roles)).toEqual([["Auditor", "Explorer"], ["Explorer"]]);
  });

  it("leaves the phases alone when the name is only set again", () => {
    expect(changeRole(base, 1, { name: "Scout" }).phases).toBe(base.phases);
  });
});

describe("removeRole", () => {
  it("drops the role from the roster and from every phase", () => {
    const patch = removeRole({ roles: [role("Auditor"), role("Scout")], phases: [phase("Audit", ["Auditor", "Scout"]), phase("Summary", ["Scout"])] }, 1);
    expect(patch.roles.map((r) => r.name)).toEqual(["Auditor"]);
    expect(patch.phases.map((p) => p.roles)).toEqual([["Auditor"], []]);
  });

  it("changes nothing for a role that is not there", () => {
    const base = { roles: [role("Auditor")], phases: [phase("Audit", ["Auditor"])] };
    const patch = removeRole(base, 4);
    expect(patch.roles).toEqual(base.roles);
    expect(patch.phases).toBe(base.phases);
  });
});

describe("additions", () => {
  it("adds a role at the end of the roster: no preset, no level, no cap, its own worktree", () => {
    expect(addedRole({ roles: [role("Auditor")] }, "New role")).toEqual([role("Auditor"), role("New role")]);
    expect(addedRole({ roles: [role("New role")] }, "New role").map((r) => r.name)).toEqual(["New role", "New role (2)"]);
  });

  it("adds a phase at the end of the flow, no roles, no gate", () => {
    expect(addedPhase({ phases: [phase("New phase")] }, "New phase")).toEqual([phase("New phase"), phase("New phase (2)")]);
  });
});

describe("phaseRoles", () => {
  const roster = [role("Harness"), role("Auditor"), role("Summariser")];

  it("adds a role in the roster's order, whatever the order they were ticked in", () => {
    expect(phaseRoles(roster, phase("Audit", ["Summariser"]), "Harness", true)).toEqual(["Harness", "Summariser"]);
  });

  it("takes a role out, and ignores one already out or already in", () => {
    expect(phaseRoles(roster, phase("Audit", ["Harness", "Auditor"]), "Harness", false)).toEqual(["Auditor"]);
    expect(phaseRoles(roster, phase("Audit", ["Auditor"]), "Harness", false)).toEqual(["Auditor"]);
    expect(phaseRoles(roster, phase("Audit", ["Auditor"]), "Auditor", true)).toEqual(["Auditor"]);
  });
});
