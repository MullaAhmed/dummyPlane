import { describe, expect, it } from "vitest";
import { AGENT_PRESET_TEMPLATES } from "@/agentPresets/templates";
import { DESIGN_AUDIT_SKILLS } from "@/agentPresets/templates/designAuditors";
import { UX_AUDIT_SKILL } from "@/agentPresets/templates/uxAuditor";
import { LEVELS } from "@/mission/router";
import { scratchFolderRefusal } from "../read";
import { GENERIC_NAME, type FleetTypeTemplate } from "../types";
import { FLEET_TYPE_TEMPLATES } from "./index";
import { fleetTypeTemplatesMessages } from "./messages";

const byId = (id: string) => FLEET_TYPE_TEMPLATES.find((template) => template.id === id)!;
const presetOf = (presetTemplateId: string | null) => AGENT_PRESET_TEMPLATES.find((template) => template.id === presetTemplateId)?.preset;
const phase = (template: FleetTypeTemplate, title: string) => template.type.phases.find((p) => p.title === title)!;

/** What a prompt may not hold: a code fence or an unfilled template would break it, a path of this machine fits no other. */
const PROMPT_UNSAFE = /`|\$\{|[A-Za-z]:[\\/]|\/Users\//;

describe("the fleet type templates", () => {
  it("are the five the first build ships, each once, none named Generic", () => {
    expect(FLEET_TYPE_TEMPLATES.map((template) => template.id)).toEqual(["design-audit", "bug-sweep", "code-review", "security-sweep", "docs-drift"]);
    const names = FLEET_TYPE_TEMPLATES.map((template) => template.type.name.trim().toLowerCase());
    expect(new Set(names).size).toBe(names.length);
    expect(names).not.toContain(GENERIC_NAME.toLowerCase());
  });

  it("describe themselves with their line of the messages", () => {
    const lines = fleetTypeTemplatesMessages.lines;
    expect(FLEET_TYPE_TEMPLATES.map((template) => template.description())).toEqual([lines.designAudit, lines.bugSweep, lines.codeReview, lines.securitySweep, lines.docsDrift]);
  });
});

describe.each(FLEET_TYPE_TEMPLATES.map((template) => [template.id, template] as const))("%s", (_id, template) => {
  const { type } = template;
  const roleNames = type.roles.map((role) => role.name);

  it("says in one line what it is for, without a final period", () => {
    expect(template.description().trim()).not.toBe("");
    expect(template.description()).not.toMatch(/\.$/);
  });

  it("has a playbook short enough for a system prompt, with no code fence, template or machine path", () => {
    expect(type.playbook.length).toBeGreaterThan(1_500);
    expect(type.playbook.length).toBeLessThan(6_000);
    expect(type.playbook).not.toMatch(PROMPT_UNSAFE);
    expect(type.playbook).toContain("Ask first");
    expect(type.playbook).toContain("Done:");
    for (const role of type.roles) expect(role.description, role.name).not.toMatch(PROMPT_UNSAFE);
    for (const p of type.phases) expect(`${p.goal} ${p.gate}`, p.title).not.toMatch(PROMPT_UNSAFE);
  });

  it("names its roles once each, whatever the case, in at most 40 characters", () => {
    for (const name of roleNames) {
      expect(name).toBe(name.trim());
      expect(name.length).toBeGreaterThan(0);
      expect(name.length).toBeLessThanOrEqual(40);
    }
    expect(new Set(roleNames.map((name) => name.toLowerCase())).size).toBe(roleNames.length);
  });

  it("runs every role on a preset template the registry has", () => {
    const ids = new Set(AGENT_PRESET_TEMPLATES.map((preset) => preset.id));
    for (const role of type.roles) {
      expect(role.presetTemplateId, role.name).not.toBeNull();
      expect(ids.has(role.presetTemplateId!), `${role.name}: ${role.presetTemplateId}`).toBe(true);
    }
  });

  it("gives each role a level of the router or none, a cap of at least one or none, and a worktree", () => {
    const levels = Object.keys(LEVELS);
    for (const role of type.roles) {
      if (role.level !== null) expect(levels, role.name).toContain(role.level);
      if (role.maxAtOnce !== null) {
        expect(Number.isInteger(role.maxAtOnce), role.name).toBe(true);
        expect(role.maxAtOnce, role.name).toBeGreaterThanOrEqual(1);
      }
      expect(["own", "shared"], role.name).toContain(role.isolation);
      expect(role.description.trim(), role.name).not.toBe("");
    }
  });

  it("shares the worktree of a role whose preset has no shell, so that dummyPlane commits what it wrote", () => {
    for (const role of type.roles) {
      if (presetOf(role.presetTemplateId)?.permission === "edits") expect(role.isolation, role.name).toBe("shared");
    }
  });

  it("puts only roster roles in its phases, and every roster role in one", () => {
    expect(type.phases.length).toBeGreaterThan(0);
    const titles = type.phases.map((p) => p.title);
    expect(new Set(titles).size).toBe(titles.length);
    for (const p of type.phases) {
      expect(p.roles.length, p.title).toBeGreaterThan(0);
      for (const name of p.roles) expect(roleNames, `${p.title}: ${name}`).toContain(name);
      expect(p.goal.trim(), p.title).not.toBe("");
    }
    const inPhases = new Set(type.phases.flatMap((p) => p.roles));
    for (const name of roleNames) expect(inPhases.has(name), name).toBe(true);
  });

  it("opens with a gate, the plan's approval, and plans each later phase from what the last one found", () => {
    expect(type.phases[0]?.gate.trim()).not.toBe("");
    expect(type.switches.planApproval).toBe("phase");
    expect(["enforced", "targets"]).toContain(type.switches.budgets);
  });

  it("caps its active agents at one or more, or leaves it to the mission", () => {
    if (type.maxActive !== null) {
      expect(Number.isInteger(type.maxActive)).toBe(true);
      expect(type.maxActive).toBeGreaterThanOrEqual(1);
    }
  });

  it("keeps its scratch folder outside the repo: empty, or under {tmp}", () => {
    expect(type.scratchFolder === "" || type.scratchFolder.startsWith("{tmp}/")).toBe(true);
    expect(scratchFolderRefusal(type.scratchFolder)).toBeNull();
  });

  it("commits its reports inside the repo, under the mission's own folder, or reports nothing", () => {
    const folder = type.reportsFolder;
    if (folder === "") return;
    expect(folder).not.toMatch(/^[\\/]/);
    expect(folder).not.toMatch(/^[A-Za-z]:/);
    expect(folder).not.toContain("\\");
    expect(folder.split("/")).not.toContain("..");
    expect(folder).toContain("{mission}");
  });
});

describe("Design audit", () => {
  const template = byId("design-audit");
  const { type } = template;

  it("commits its reports under docs/audits, six agents at most, its budgets only targets", () => {
    expect(type.reportsFolder).toBe("docs/audits/{mission}");
    expect(type.maxActive).toBe(6);
    expect(type.switches).toEqual({ budgets: "targets", planApproval: "phase" });
  });

  it("has one auditor per design skill, each on a preset holding that one skill: the isolation gate is the preset", () => {
    for (const skill of DESIGN_AUDIT_SKILLS) {
      const roles = type.roles.filter((role) => presetOf(role.presetTemplateId)?.skills?.includes(skill));
      expect(roles, skill).toHaveLength(1);
      expect(presetOf(roles[0]!.presetTemplateId)?.skills).toEqual([skill]);
    }
    const ux = type.roles.filter((role) => presetOf(role.presetTemplateId)?.skills?.includes(UX_AUDIT_SKILL));
    expect(ux).toHaveLength(1);
    expect(presetOf(ux[0]!.presetTemplateId)?.skills).toEqual(["ux-audit"]);
  });

  it("runs two journey engineers at once at most: Chrome", () => {
    expect(type.roles.find((role) => role.name === "Journey engineer")?.maxAtOnce).toBe(2);
  });

  it("holds for the user at its four gates: the plan, the spike, a missing skill, the cards", () => {
    expect(type.phases.map((p) => p.title)).toEqual(["Harness", "Capture", "Audit", "Summary", "Cards"]);
    for (const title of ["Harness", "Capture", "Audit", "Cards"]) expect(phase(template, title).gate.trim(), title).not.toBe("");
    expect(phase(template, "Summary").gate).toBe("");
    expect(phase(template, "Capture").gate).toContain("is this your app?");
  });

  it("keeps the harness and the captures outside the repo, in the scratch folder its type gives: the Fleet does not ask for one", () => {
    expect(type.scratchFolder).toBe("{tmp}/design-audit/{mission}");
    expect(scratchFolderRefusal(type.scratchFolder, "D:/Projects/app")).toBeNull();
    expect(type.playbook).toContain("Nothing about the scratch folder: the type gives it");
    expect(type.playbook).not.toContain("the folder the user's instructions name");
    expect(type.playbook).not.toContain("never inside the repo");
    expect(type.playbook).toContain("is this your app?");
  });
});

describe("Bug sweep", () => {
  const { type } = byId("bug-sweep");

  it("waits for the user at the plan only, so that it runs overnight", () => {
    for (const p of type.phases.slice(1)) expect(p.gate, p.title).toBe("");
  });

  it("checks every fix with a verifier who did not write it, and reports nothing into the repo", () => {
    expect(type.roles.map((role) => role.presetTemplateId)).toEqual(["bug-triager", "fixer", "fix-verifier"]);
    expect(type.reportsFolder).toBe("");
    expect(type.playbook).toContain("deletes, skips or loosens a test");
  });
});

describe("Code review", () => {
  const { type } = byId("code-review");

  it("reads the change through five lenses, each on a preset of its own", () => {
    const lenses = type.phases.find((p) => p.title === "Review")!.roles.map((name) => type.roles.find((role) => role.name === name)!.presetTemplateId);
    expect(lenses).toEqual(["reviewer-correctness", "reviewer-security", "reviewer-tests", "reviewer-copy", "reviewer-performance"]);
    expect(type.reportsFolder).toBe("docs/reviews/{mission}");
  });
});

describe("Security sweep and Docs drift", () => {
  it("keep their findings out of the repository's files", () => {
    expect(byId("security-sweep").type.reportsFolder).toBe("");
    expect(byId("security-sweep").type.playbook).toContain("never in a file");
    expect(byId("docs-drift").type.reportsFolder).toBe("");
  });

  it("give no scratch folder, nor do the bug sweep and the code review: only the design audit builds one", () => {
    for (const id of ["bug-sweep", "code-review", "security-sweep", "docs-drift"]) expect(byId(id).type.scratchFolder, id).toBe("");
  });

  it("review a surface with the code review's security lens, and a fixed doc with the docs checker", () => {
    expect(byId("security-sweep").type.roles.find((role) => role.name === "Surface reviewer")?.presetTemplateId).toBe("reviewer-security");
    const drift = byId("docs-drift").type.roles;
    expect(drift.find((role) => role.name === "Reviewer")?.presetTemplateId).toBe(drift.find((role) => role.name === "Checker")?.presetTemplateId);
  });
});
