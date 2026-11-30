// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { GENERIC_SWITCHES, type FleetRole, type FleetType } from "@/fleetTypes/types";
import { proposedAmendment } from "./amendment";
import { rosterLookup } from "./fleetType";
import { NEW_MISSION, proposedPlan, proposedTasks, readMission, withRoleLevel, type Mission, type PlanPreset, type PresetLookup, type QueuedTask, type RoleLookup } from "./mission";

/**
 * A task names a role of its fleet type's roster (docs/design/fleets.md, "How it applies"): what a plan, a queued task
 * and an amendment read of it, what they refuse, and what a mission saves of it.
 */

vi.mock("@excalidraw/excalidraw", () => ({}));

const role = (name: string, extra: Partial<FleetRole> = {}): FleetRole => ({ name, description: `${name} does its part.`, presetId: null, level: null, maxAtOnce: null, isolation: "own", ...extra });
const typeOf = (roles: FleetRole[], extra: Partial<FleetType> = {}): FleetType => ({
  id: "t1",
  name: "Design audit",
  description: "Audit a UI.",
  playbook: "",
  roles,
  phases: [],
  switches: { ...GENERIC_SWITCHES },
  maxActive: null,
  reportsFolder: "",
  scratchFolder: "",
  templateId: null,
  ...extra,
});

const AUDITOR_KIT: PlanPreset = { id: "p-audit", name: "Auditor kit" };
const FRONTEND: PlanPreset = { id: "p-front", name: "Frontend" };
const roster = [role("Auditor", { presetId: AUDITOR_KIT.id, level: "eleve", maxAtOnce: 2, isolation: "shared" }), role("Journey", { maxAtOnce: 3 }), role("Reporter", { presetId: "p-gone" })];
/** The roster read as a plan reads it, the repo's presets being Auditor kit and Frontend (Reporter's was deleted). */
const lookup = (): RoleLookup => rosterLookup(typeOf(roster), new Map([[AUDITOR_KIT.id, AUDITOR_KIT], [FRONTEND.id, FRONTEND]]));
const presets = (): PresetLookup => {
  const known = [AUDITOR_KIT, FRONTEND];
  return { names: known.map((p) => p.name), find: (name) => known.find((p) => p.name.toLowerCase() === name.trim().toLowerCase()) };
};

const task = (agent: string, extra: object = {}) => ({ titre: "Login", consigne: "Fais le login", agent, budget_min: 20, ...extra });
const args = (...sous_taches: object[]) => ({ nom: "Auth", tache: "Ajoute l'authentification", sous_taches });
const item = (extra: object = {}) => ({ titre: "A", consigne: "Fais-le", budget_min: 20, ...extra });
const planOf = (result: ReturnType<typeof proposedPlan>) => {
  if (typeof result === "string") throw new Error(result);
  return result.plan;
};

describe("a sub-task's role", () => {
  it("is stored with its preset and its default level, its name in the roster's case", () => {
    const [first] = planOf(proposedPlan(args(task("nouveau", { role: "  AUDITOR " })), NEW_MISSION, [], [], [], undefined, lookup()));
    expect(first).toMatchObject({ agent: "nouveau", level: "eleve", preset: AUDITOR_KIT, role: { name: "Auditor", maxAtOnce: 2, shared: true } });
  });

  it("keeps the cap and the shared worktree only when the role has them", () => {
    const [plain] = planOf(proposedPlan(args(task("nouveau", { role: "reporter" })), NEW_MISSION, [], [], [], undefined, lookup()));
    expect(plain.role).toEqual({ name: "Reporter" });
    const [capped] = planOf(proposedPlan(args(task("nouveau", { role: "journey" })), NEW_MISSION, [], [], [], undefined, lookup()));
    expect(capped.role).toEqual({ name: "Journey", maxAtOnce: 3 });
    expect(capped).not.toHaveProperty("level");
    expect(capped).not.toHaveProperty("preset");
  });

  it("gives way to the level the plan gives: the role's is the default", () => {
    const [first] = planOf(proposedPlan(args(task("nouveau", { role: "Auditor", niveau: "faible" })), NEW_MISSION, [], [], [], undefined, lookup()));
    expect(first.level).toBe("faible");
  });

  it("satisfies the router's need of a level when the role has one, and not when it has none", () => {
    const routed: Mission = { ...NEW_MISSION, router: true };
    const [first] = planOf(proposedPlan(args(task("nouveau", { role: "Auditor" })), routed, [], [], [], undefined, lookup()));
    expect(first.level).toBe("eleve");
    expect(proposedPlan(args(task("nouveau", { role: "Journey" })), routed, [], [], [], undefined, lookup())).toBe("Sub-task 1: a level (low, medium, high or extreme) — the router chooses the agent's model with it.");
    expect(proposedTasks({ tasks: [item({ role: "Auditor" })] }, routed, [], [], undefined, lookup())).toEqual([expect.objectContaining({ title: "A", level: "eleve", role: { name: "Auditor", maxAtOnce: 2, shared: true } })]);
  });

  it("is refused when the roster has no such role, listing the roles it has", () => {
    expect(proposedPlan(args(task("nouveau", { role: "Ghost" })), NEW_MISSION, [], [], [], undefined, lookup())).toBe(
      'Task 1: this fleet type\'s roster has no role "Ghost". Its roles: Auditor, Journey, Reporter. Name one of them, or leave role out.',
    );
    expect(proposedTasks({ tasks: [item({ role: "Ghost" })] }, NEW_MISSION, [], [], undefined, lookup())).toContain("Its roles: Auditor, Journey, Reporter");
  });

  it("is refused by an empty roster, which says it is empty", () => {
    const empty = rosterLookup(typeOf([]), new Map());
    expect(proposedPlan(args(task("nouveau", { role: "Auditor" })), NEW_MISSION, [], [], [], undefined, empty)).toBe(
      'Task 1: this fleet type\'s roster is empty, so no role is named "Auditor": leave role out.',
    );
  });

  it("is refused on a fleet with no roster, saying why: Generic, a deleted type, a type not read", () => {
    const none = (why: "generic" | "deleted" | "unread"): RoleLookup => ({ names: [], find: () => undefined, none: why });
    expect(proposedPlan(args(task("nouveau", { role: "Auditor" })), NEW_MISSION, [], [], [], undefined, none("generic"))).toBe(
      "Task 1: this fleet has no roster, being Generic (it has no fleet type): name a preset instead, or leave role out.",
    );
    expect(proposedPlan(args(task("nouveau", { role: "Auditor" })), NEW_MISSION, [], [], [], undefined, none("deleted"))).toBe(
      "Task 1: this fleet's type was deleted, so it runs as Generic and has no roster: name a preset instead, or leave role out.",
    );
    expect(proposedTasks({ tasks: [item({ role: "Auditor" })] }, NEW_MISSION, [], [], undefined, none("unread"))).toBe("Task 1: this fleet's type could not be read: leave role out, or try again.");
  });

  it("is refused when it is not a name", () => {
    const shape = "Task 1: role is the name of one of the roles of this fleet type's roster, as your instructions list them.";
    expect(proposedPlan(args(task("nouveau", { role: 3 })), NEW_MISSION, [], [], [], undefined, lookup())).toBe(shape);
    expect(proposedPlan(args(task("nouveau", { role: "   " })), NEW_MISSION, [], [], [], undefined, lookup())).toBe(shape);
    expect(proposedTasks({ tasks: [item({ role: ["Auditor"] })] }, NEW_MISSION, [], [], undefined, lookup())).toBe(shape);
  });

  it("is refused on a linked agent's sub-task, which keeps its own setup", () => {
    expect(proposedPlan(args(task("Hulk", { role: "Auditor" })), NEW_MISSION, ["Hulk"], [], [], undefined, lookup())).toBe('Sub-task 1: role only goes with agent "new": a linked agent keeps its own setup.');
  });

  it("is none when left out, null or empty, and the roster is not asked", () => {
    for (const given of [undefined, null, ""]) {
      const [first] = planOf(proposedPlan(args(task("nouveau", { role: given })), NEW_MISSION, [], [], [], undefined, lookup()));
      expect(first).not.toHaveProperty("role");
      expect(proposedTasks({ tasks: [item({ role: given })] }, NEW_MISSION, [], [], undefined, lookup())).toEqual([{ title: "A", brief: "Fais-le", budgetMin: 20 }]);
    }
    // Not even a linked agent's sub-task is refused for an empty role.
    expect(planOf(proposedPlan(args(task("Hulk", { role: "" })), NEW_MISSION, ["Hulk"], [], [], undefined, lookup()))[0]).toMatchObject({ agent: "Hulk" });
  });

  it("is not read without a roster: a call that takes none (hand_off) leaves it out", () => {
    const [first] = planOf(proposedPlan(args(task("nouveau", { role: "Ghost" })), NEW_MISSION, []));
    expect(first).not.toHaveProperty("role");
    expect(proposedTasks({ tasks: [item({ role: 3 })] }, NEW_MISSION, [])).toEqual([{ title: "A", brief: "Fais-le", budgetMin: 20 }]);
  });

  it("goes with the preset it brings: the same preset by name is accepted", () => {
    const [first] = planOf(proposedPlan(args(task("nouveau", { role: "Auditor", preset: " auditor KIT " })), NEW_MISSION, [], [], [], presets(), lookup()));
    expect(first).toMatchObject({ role: { name: "Auditor" }, preset: AUDITOR_KIT });
    expect(proposedTasks({ tasks: [item({ role: "Auditor", preset: "Auditor kit" })] }, NEW_MISSION, [], [], presets(), lookup())).toEqual([expect.objectContaining({ preset: AUDITOR_KIT, role: expect.objectContaining({ name: "Auditor" }) })]);
  });

  it("is refused beside another preset, naming both", () => {
    expect(proposedPlan(args(task("nouveau", { role: "Auditor", preset: "Frontend" })), NEW_MISSION, [], [], [], presets(), lookup())).toBe(
      'Task 1: role "Auditor" brings the preset "Auditor kit", not "Frontend": leave preset out (the role brings its own), or name a role that brings "Frontend".',
    );
    expect(proposedTasks({ tasks: [item({ role: "Auditor", preset: "Frontend" })] }, NEW_MISSION, [], [], presets(), lookup())).toContain('role "Auditor" brings the preset "Auditor kit", not "Frontend"');
  });

  it("is refused beside a preset when it brings none", () => {
    expect(proposedPlan(args(task("nouveau", { role: "Journey", preset: "Frontend" })), NEW_MISSION, [], [], [], presets(), lookup())).toBe(
      'Task 1: role "Journey" brings no preset, and preset names "Frontend": leave one of them out.',
    );
  });

  it("is kept without a preset its repo lacks: the role's preset was deleted, the task still has the role", () => {
    // Reporter names p-gone, which the presets map does not hold.
    const [first] = planOf(proposedPlan(args(task("nouveau", { role: "Reporter" })), NEW_MISSION, [], [], [], undefined, lookup()));
    expect(first.role).toEqual({ name: "Reporter" });
    expect(first).not.toHaveProperty("preset");
  });
});

describe("a role's level", () => {
  it("is given to a task that gives none, and a given level, even an empty roster's miss, is left alone", () => {
    expect(withRoleLevel({ titre: "A", role: "Auditor" }, lookup())).toEqual({ titre: "A", role: "Auditor", niveau: "eleve" });
    expect(withRoleLevel({ titre: "A", role: "auditor", niveau: null }, lookup())).toMatchObject({ niveau: "eleve" });
    expect(withRoleLevel({ titre: "A", role: "Auditor", niveau: "faible" }, lookup())).toEqual({ titre: "A", role: "Auditor", niveau: "faible" });
  });

  it("changes nothing for a role with no level, an unknown role, a role that is no name, or no roster", () => {
    const same = { titre: "A", role: "Journey" };
    expect(withRoleLevel(same, lookup())).toBe(same);
    const ghost = { titre: "A", role: "Ghost" };
    expect(withRoleLevel(ghost, lookup())).toBe(ghost);
    const number = { titre: "A", role: 3 };
    expect(withRoleLevel(number, lookup())).toBe(number);
    const plain = { titre: "A" };
    expect(withRoleLevel(plain, lookup())).toBe(plain);
    const named = { titre: "A", role: "Auditor" };
    expect(withRoleLevel(named, undefined)).toBe(named);
  });
});

describe("a Generic fleet's plan", () => {
  it("is what it was: no role key, whatever the plan names", () => {
    const [first, second] = planOf(proposedPlan(args(task("nouveau"), { ...task("nouveau"), titre: "API", niveau: "faible" }), NEW_MISSION, []));
    expect(first).toEqual({ title: "Login", brief: "Fais le login", budgetMin: 20, agent: "nouveau" });
    expect(second).toEqual({ title: "API", brief: "Fais le login", budgetMin: 20, level: "faible", agent: "nouveau" });
    expect(first).not.toHaveProperty("role");
    expect(proposedTasks({ tasks: [item()] }, NEW_MISSION, [])).toEqual([{ title: "A", brief: "Fais-le", budgetMin: 20 }]);
  });

  it("is what it was beside presets, with a roster of none read for a task that names no role", () => {
    const [first] = planOf(proposedPlan(args(task("nouveau", { preset: "Frontend" })), NEW_MISSION, [], [], [], presets()));
    expect(first).toEqual({ title: "Login", brief: "Fais le login", budgetMin: 20, agent: "nouveau", preset: FRONTEND });
  });
});

describe("what a mission saves of its tasks' roles", () => {
  const waiting: QueuedTask = { title: "B", brief: "b", budgetMin: 5, role: { name: "Auditor", maxAtOnce: 2, shared: true } };
  const read = (extra: Record<string, unknown>) =>
    readMission(
      JSON.parse(
        JSON.stringify({
          state: "en_cours",
          plan: [{ ...waiting, title: "A", agent: "nouveau" }],
          queue: [waiting],
          amendment: { task: "More", tasks: [{ ...waiting, title: "E" }], drop: [] },
          members: [],
          ...extra,
        }),
      ),
    );

  it("keeps it on the plan, the queue and the amendment, as it was saved", () => {
    const saved = read({});
    const kept = { name: "Auditor", maxAtOnce: 2, shared: true };
    expect(saved?.plan?.[0].role).toEqual(kept);
    expect(saved?.queue?.[0].role).toEqual(kept);
    expect(saved?.amendment?.tasks[0].role).toEqual(kept);
    expect(readMission(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
  });

  it("keeps a role with neither a cap nor a shared worktree as its name alone", () => {
    expect(read({ queue: [{ ...waiting, role: { name: "Reporter" } }] })?.queue?.[0].role).toEqual({ name: "Reporter" });
  });

  it("drops a cap that is not a whole number of one or more, keeping the role", () => {
    for (const maxAtOnce of [0, 1.5, "2", -1, null, Number.NaN]) {
      expect(read({ queue: [{ ...waiting, role: { name: "Auditor", maxAtOnce } }] })?.queue?.[0].role).toEqual({ name: "Auditor" });
    }
    expect(read({ queue: [{ ...waiting, role: { name: "Auditor", maxAtOnce: 1 } }] })?.queue?.[0].role).toEqual({ name: "Auditor", maxAtOnce: 1 });
  });

  it("drops a role with a blank name or none, and one that is no object", () => {
    for (const role of [{ name: "   " }, { name: 3 }, {}, "Auditor", 4, null]) {
      expect(read({ queue: [{ ...waiting, role }] })?.queue?.[0]).not.toHaveProperty("role");
    }
  });

  it("keeps a shared worktree only when it is true", () => {
    expect(read({ queue: [{ ...waiting, role: { name: "Auditor", shared: "yes" } }] })?.queue?.[0].role).toEqual({ name: "Auditor" });
  });

  it("keeps the mission's folders, a blank part dropped, and none when both are", () => {
    expect(read({ folders: { reports: "docs/audits/auth", scratch: "C:/tmp/dummyplane/p1/auth" } })?.folders).toEqual({ reports: "docs/audits/auth", scratch: "C:/tmp/dummyplane/p1/auth" });
    expect(read({ folders: { reports: "  docs/audits/auth  ", scratch: "   " } })?.folders).toEqual({ reports: "docs/audits/auth" });
    expect(read({ folders: { reports: "", scratch: "C:/tmp/x" } })?.folders).toEqual({ scratch: "C:/tmp/x" });
    expect(read({ folders: { reports: "", scratch: "  " } })?.folders).toBeUndefined();
    expect(read({ folders: { reports: 3, scratch: null } })?.folders).toBeUndefined();
    expect(read({ folders: "docs" })?.folders).toBeUndefined();
    expect(read({})?.folders).toBeUndefined();
  });
});

describe("a waiting task's role, in an amendment", () => {
  const mission = (queue: QueuedTask[]): Mission => ({ ...NEW_MISSION, state: "en_cours", maxAgents: 2, members: [], queue });
  const audit: QueuedTask = { title: "API", brief: "Do API", budgetMin: 30, level: "eleve", role: { name: "Auditor", maxAtOnce: 2, shared: true }, preset: AUDITOR_KIT };
  const bare: QueuedTask = { title: "Docs", brief: "Do Docs", budgetMin: 30, preset: FRONTEND };
  const sub = (titre: string, extra: Record<string, unknown> = {}) => ({ titre, consigne: `Do ${titre} again`, agent: "nouveau", budget_min: 15, ...extra });
  const amend = (queue: QueuedTask[], sous_taches: object[], drop: string[] = []) => proposedAmendment({ tache: "The user wants it fixed", sous_taches, drop }, mission(queue), [], [], [], presets(), lookup());
  const tasksOf = (result: ReturnType<typeof amend>) => {
    if (typeof result === "string") throw new Error(result);
    return result.amendment.tasks;
  };

  it("is kept by an edit that leaves role out, with the preset it brought", () => {
    const [edited] = tasksOf(amend([audit, bare], [sub("API", { consigne: "Do the API v2" })]));
    expect(edited).toMatchObject({ title: "API", brief: "Do the API v2", role: audit.role, preset: AUDITOR_KIT });
  });

  it("is taken away by role null or empty, and the preset it brought goes with it", () => {
    for (const given of [null, ""]) {
      const [edited] = tasksOf(amend([audit, bare], [sub("API", { role: given })]));
      expect(edited).not.toHaveProperty("role");
      expect(edited).not.toHaveProperty("preset");
    }
  });

  it("takes away only the preset the role brought: a waiting task with no role keeps its own", () => {
    const [edited] = tasksOf(amend([audit, bare], [sub("Docs", { role: null })]));
    expect(edited).not.toHaveProperty("role");
    expect(edited.preset).toEqual(FRONTEND);
  });

  it("takes away the role and names another preset in the same edit: the preset named stands", () => {
    const [edited] = tasksOf(amend([audit, bare], [sub("API", { role: null, preset: "Frontend" })]));
    expect(edited).not.toHaveProperty("role");
    expect(edited.preset).toEqual(FRONTEND);
  });

  it("is refused a preset other than the one it brought, when the edit leaves role out", () => {
    expect(amend([audit, bare], [sub("API", { preset: "Frontend" })])).toBe(
      'Task 1: it keeps its role "Auditor", which brings the preset "Auditor kit": to change its preset, give role too (another role, or null to take the role away).',
    );
    expect(amend([audit, bare], [sub("API", { preset: "" })])).toContain('keeps its role "Auditor"');
  });

  it("is told, when the role it keeps brings no preset, that it brings none", () => {
    const journey: QueuedTask = { title: "Walk", brief: "Do Walk", budgetMin: 30, role: { name: "Journey", maxAtOnce: 3 } };
    expect(amend([journey], [sub("Walk", { preset: "Frontend" })])).toBe(
      'Task 1: it keeps its role "Journey", which brings no preset: to change its preset, give role too (another role, or null to take the role away).',
    );
  });

  it("accepts the preset its role brought, named again", () => {
    const [edited] = tasksOf(amend([audit], [sub("API", { preset: "Auditor kit" })]));
    expect(edited).toMatchObject({ role: audit.role, preset: AUDITOR_KIT });
  });

  it("is replaced by an edit that names another role, whose preset it takes", () => {
    const [edited] = tasksOf(amend([bare, audit], [sub("Docs", { role: "Auditor" })]));
    expect(edited).toMatchObject({ title: "Docs", role: { name: "Auditor", maxAtOnce: 2, shared: true }, preset: AUDITOR_KIT });
    const [other] = tasksOf(amend([audit], [sub("API", { role: "Journey" })]));
    expect(other.role).toEqual({ name: "Journey", maxAtOnce: 3 });
    // Journey brings no preset: the Auditor's went with its role.
    expect(other).not.toHaveProperty("preset");
  });

  it("is given to a task the amendment adds, with its kit and level", () => {
    const [added] = tasksOf(amend([bare], [sub("Tests", { role: "auditor" })]));
    expect(added).toMatchObject({ title: "Tests", level: "eleve", role: { name: "Auditor", maxAtOnce: 2, shared: true }, preset: AUDITOR_KIT });
  });

  it("is taken away by role null or empty with no roster read: an edit that leaves the roster out", () => {
    for (const given of [null, ""]) {
      const result = proposedAmendment({ tache: "More", sous_taches: [sub("API", { role: given })] }, mission([audit, bare]), [], [], [], presets());
      const [edited] = tasksOf(result);
      expect(edited).not.toHaveProperty("role");
      expect(edited).not.toHaveProperty("preset");
    }
    // Without the roster, a role that names something is not read, as a preset would not be without the repo's presets.
    const [kept] = tasksOf(proposedAmendment({ tache: "More", sous_taches: [sub("API", { consigne: "again" })] }, mission([audit]), [], [], [], presets()));
    expect(kept).toMatchObject({ role: audit.role, preset: AUDITOR_KIT });
  });

  it("is refused by name when the roster lacks it, and nothing is proposed", () => {
    expect(amend([audit], [sub("API", { role: "Ghost" })])).toContain('this fleet type\'s roster has no role "Ghost". Its roles: Auditor, Journey, Reporter.');
    const none: RoleLookup = { names: [], find: () => undefined, none: "generic" };
    expect(proposedAmendment({ tache: "More", sous_taches: [sub("Tests", { role: "Auditor" })] }, mission([audit]), [], [], [], presets(), none)).toContain("being Generic");
  });

  it("keeps a Generic fleet's edits as they were: a waiting task's preset kept, taken away or replaced, no role anywhere", () => {
    const edits = (extra: Record<string, unknown>) => tasksOf(proposedAmendment({ tache: "More", sous_taches: [sub("Docs", extra)] }, mission([bare]), [], [], [], presets()));
    expect(edits({})[0]).toMatchObject({ title: "Docs", preset: FRONTEND });
    expect(edits({ preset: "" })[0]).not.toHaveProperty("preset");
    expect(edits({ preset: "Auditor kit" })[0].preset).toEqual(AUDITOR_KIT);
    for (const task of [edits({}), edits({ preset: "" }), edits({ preset: "Auditor kit" })]) expect(task[0]).not.toHaveProperty("role");
  });
});
