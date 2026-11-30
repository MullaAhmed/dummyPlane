// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { agentPresetsStore } from "@/agentPresets/store";
import type { AgentPresetTemplate } from "@/agentPresets/templates";
import type { AgentPreset } from "@/agentPresets/types";
import { createFromTemplate } from "./fromTemplate";
import { FleetTypeError, fleetTypesStore } from "./store";
import type { FleetRoleTemplate, FleetTypeTemplate } from "./types";

const PROJECT = "proj1";
/** The database's settings, as the faked backend keeps them, and what was written to it, in order. */
let settings: Map<string, unknown>;
let writes: string[];
let readFails: string | null;

const preset = (id: string, name: string, patch: Partial<AgentPreset> = {}): AgentPreset => ({
  id,
  name,
  agent: "claude",
  model: null,
  effort: null,
  permission: null,
  skills: [],
  plugins: [],
  mcpServers: [],
  subagents: [],
  carriedMcpServers: [],
  instructions: "",
  ...patch,
});

const reviewer: AgentPresetTemplate = { id: "reviewer", description: () => "Reviews a diff", preset: { name: "Reviewer", skills: ["lint"], instructions: "Be adversarial" } };
const scout: AgentPresetTemplate = { id: "scout", description: () => "Scouts a repo", preset: { name: "Scout", mcpServers: ["fs"] } };
const PRESET_TEMPLATES = [reviewer, scout];

const roleOf = (name: string, presetTemplateId: string | null, patch: Partial<FleetRoleTemplate> = {}): FleetRoleTemplate => ({
  name,
  description: `${name} works`,
  presetTemplateId,
  level: "moyen",
  maxAtOnce: null,
  isolation: "own",
  ...patch,
});

const audit: FleetTypeTemplate = {
  id: "audit",
  description: () => "A rendered audit",
  type: {
    name: "Audit",
    playbook: "Harness first",
    roles: [roleOf("Lead", "scout", { level: "eleve", maxAtOnce: 1 }), roleOf("Auditor A", "reviewer", { isolation: "shared", maxAtOnce: 2 }), roleOf("Auditor B", "reviewer"), roleOf("Writer", null)],
    phases: [{ title: "Audit", goal: "Read it", roles: ["Auditor A", "Auditor B"], gate: "Which lenses?" }],
    switches: { budgets: "targets", planApproval: "phase" },
    maxActive: 6,
    reportsFolder: "docs/audits/{mission}",
    scratchFolder: "{tmp}/audit/{mission}",
  },
};

beforeEach(() => {
  settings = new Map();
  writes = [];
  readFails = null;
  mockIPC((cmd, args) => {
    const a = (args ?? {}) as Record<string, unknown>;
    switch (cmd) {
      case "get_setting":
        if (readFails && (a.key as string).startsWith(readFails)) throw { kind: "db", message: "database is locked" };
        return settings.get(a.key as string) ?? null;
      case "set_setting":
        writes.push(a.key as string);
        settings.set(a.key as string, structuredClone(a.value));
        return null;
      default:
        return null;
    }
  });
  agentPresetsStore.setState({ byProject: {}, status: {}, deleted: {}, version: 0 });
  fleetTypesStore.setState({ byProject: {}, status: {} });
});
afterEach(() => clearMocks());

const presetsOf = () => agentPresetsStore.getState().list(PROJECT);
const savedPresets = () => (settings.get(`agentPresets.${PROJECT}`) as { presets: AgentPreset[] } | undefined)?.presets ?? [];

describe("createFromTemplate", () => {
  it("makes the presets its roles need, from their templates, and points each role at its own", async () => {
    const made = await createFromTemplate(PROJECT, audit, PRESET_TEMPLATES);
    expect(presetsOf().map((p) => p.name)).toEqual(["Scout", "Reviewer"]);
    expect(presetsOf()[1]).toMatchObject({ skills: ["lint"], instructions: "Be adversarial", agent: "claude" });
    expect(made.createdPresets.map((p) => p.name)).toEqual(["Scout", "Reviewer"]);
    const [scoutPreset, reviewerPreset] = presetsOf();
    expect(made.type.roles.map((r) => r.presetId)).toEqual([scoutPreset.id, reviewerPreset.id, reviewerPreset.id, null]);
    expect(savedPresets().map((p) => p.name)).toEqual(["Scout", "Reviewer"]);
  });

  it("finds the repo's preset by the template's name, whatever the case, and makes none of it", async () => {
    settings.set(`agentPresets.${PROJECT}`, { presets: [preset("mine", "reviewer", { skills: ["my own"] })], defaultId: null, subagentDefaultId: null });
    const made = await createFromTemplate(PROJECT, audit, PRESET_TEMPLATES);
    expect(presetsOf().map((p) => p.name)).toEqual(["reviewer", "Scout"]);
    expect(made.createdPresets.map((p) => p.name)).toEqual(["Scout"]);
    expect(made.type.roles.map((r) => r.presetId)).toEqual([presetsOf()[1].id, "mine", "mine", null]);
    // Its own, edited by the user, is not touched.
    expect(presetsOf()[0].skills).toEqual(["my own"]);
  });

  it("makes no preset when the repo has them all", async () => {
    settings.set(`agentPresets.${PROJECT}`, { presets: [preset("p1", "Scout"), preset("p2", "Reviewer")], defaultId: null, subagentDefaultId: null });
    const made = await createFromTemplate(PROJECT, audit, PRESET_TEMPLATES);
    expect(made.createdPresets).toEqual([]);
    expect(made.type.roles.map((r) => r.presetId)).toEqual(["p1", "p2", "p2", null]);
    expect(writes).toEqual([`fleetTypes.${PROJECT}`]);
  });

  it("makes one preset for two roles that name one preset template: they go one after the other", async () => {
    const both: FleetTypeTemplate = { ...audit, type: { ...audit.type, roles: [roleOf("A", "reviewer"), roleOf("B", "reviewer"), roleOf("C", "reviewer")], phases: [] } };
    const made = await createFromTemplate(PROJECT, both, PRESET_TEMPLATES);
    expect(presetsOf().map((p) => p.name)).toEqual(["Reviewer"]);
    expect(new Set(made.type.roles.map((r) => r.presetId)).size).toBe(1);
  });

  it("adds the type as an ordinary one: the template's description, its id, and the rest of what it sets up", async () => {
    const made = await createFromTemplate(PROJECT, audit, PRESET_TEMPLATES);
    expect(made.type).toMatchObject({
      name: "Audit",
      description: "A rendered audit",
      templateId: "audit",
      playbook: "Harness first",
      phases: [{ title: "Audit", goal: "Read it", roles: ["Auditor A", "Auditor B"], gate: "Which lenses?" }],
      switches: { budgets: "targets", planApproval: "phase" },
      maxActive: 6,
      reportsFolder: "docs/audits/{mission}",
      scratchFolder: "{tmp}/audit/{mission}",
    });
    expect(made.type.roles[0]).toEqual({ name: "Lead", description: "Lead works", presetId: presetsOf()[0].id, level: "eleve", maxAtOnce: 1, isolation: "own" });
    expect(made.type.roles[1]).toMatchObject({ name: "Auditor A", isolation: "shared", maxAtOnce: 2 });
    // The store holds it, and what is saved is what the store holds: no preset template id is left in a role.
    expect(fleetTypesStore.getState().get(PROJECT, made.type.id)).toEqual(made.type);
    expect(settings.get(`fleetTypes.${PROJECT}`)).toEqual({ types: [made.type] });
    expect(JSON.stringify(made.type)).not.toContain("presetTemplateId");
  });

  it("leaves the template as it was: a type made from it shares none of its lists", async () => {
    const before = structuredClone(audit.type);
    const made = await createFromTemplate(PROJECT, audit, PRESET_TEMPLATES);
    expect(audit.type).toEqual(before);
    expect(made.type.phases).not.toBe(audit.type.phases);
    expect(made.type.phases[0].roles).not.toBe(audit.type.phases[0].roles);
    expect(made.type.switches).not.toBe(audit.type.switches);
  });

  it('takes a free name when its own is taken, whatever the case: "Audit (2)"', async () => {
    settings.set(`fleetTypes.${PROJECT}`, { types: [{ id: "t0", name: "AUDIT" }] });
    const made = await createFromTemplate(PROJECT, audit, PRESET_TEMPLATES);
    expect(made.type.name).toBe("Audit (2)");
    expect(fleetTypesStore.getState().list(PROJECT).map((t) => t.name)).toEqual(["AUDIT", "Audit (2)"]);
    expect((await createFromTemplate(PROJECT, audit, PRESET_TEMPLATES)).type.name).toBe("Audit (3)");
  });

  it("adds it to the project it was asked for, and nothing to another", async () => {
    await createFromTemplate(PROJECT, audit, PRESET_TEMPLATES);
    expect(writes.filter((key) => !key.endsWith(PROJECT))).toEqual([]);
    expect(fleetTypesStore.getState().list("other")).toEqual([]);
  });

  it("makes a type with no preset template at all without touching the presets", async () => {
    const plain: FleetTypeTemplate = { ...audit, type: { ...audit.type, roles: [roleOf("Solo", null)], phases: [] } };
    const made = await createFromTemplate(PROJECT, plain, PRESET_TEMPLATES);
    expect(made.createdPresets).toEqual([]);
    expect(made.type.roles[0].presetId).toBeNull();
    expect(writes).toEqual([`fleetTypes.${PROJECT}`]);
  });
});

describe("what it refuses, before it makes anything", () => {
  const refusal = async (promise: Promise<unknown>) => {
    try {
      await promise;
    } catch (error) {
      if (error instanceof FleetTypeError) return { code: error.code, subject: error.subject };
      throw error;
    }
    return undefined;
  };

  it("refuses a role that names a preset template this version does not have, and makes no preset for the roles before it", async () => {
    const stale: FleetTypeTemplate = { ...audit, type: { ...audit.type, roles: [roleOf("Lead", "scout"), roleOf("Ghost", "gone")] } };
    expect(await refusal(createFromTemplate(PROJECT, stale, PRESET_TEMPLATES))).toEqual({ code: "presetTemplateMissing", subject: "gone" });
    expect(writes).toEqual([]);
    expect(presetsOf()).toEqual([]);
  });

  it("refuses when the project's presets could not be read, and writes nothing", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    readFails = "agentPresets";
    expect(await refusal(createFromTemplate(PROJECT, audit, PRESET_TEMPLATES))).toEqual({ code: "notRead", subject: undefined });
    expect(writes).toEqual([]);
    warn.mockRestore();
  });

  it("refuses when the project's types could not be read, and makes no preset", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    readFails = "fleetTypes";
    expect(await refusal(createFromTemplate(PROJECT, audit, PRESET_TEMPLATES))).toEqual({ code: "notRead", subject: undefined });
    expect(writes).toEqual([]);
    warn.mockRestore();
  });
});
