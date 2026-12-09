import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectPresets } from "../types";

// The store reads and writes through ./ipc (the database): a memory stands in for it.
const saved = vi.hoisted(() => ({ value: null as unknown }));
vi.mock("../ipc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../ipc")>()),
  readSavedPresets: vi.fn(async () => (saved.value ?? { presets: [], defaultId: null, subagentDefaultId: null }) as ProjectPresets),
  savePresets: vi.fn(async (_projectId: string, value: ProjectPresets) => {
    saved.value = value;
  }),
}));

import { FLEET_TYPE_TEMPLATES } from "@/fleetTypes/templates";
import { EFFORT_LEVELS } from "@/mission/router";
import { agentPresetsMessages } from "../messages";
import { createAgentPresetsStore } from "../store";
import { AGENT_PRESET_TEMPLATES } from "../templates";
import { readAgentPreset, type AgentPreset } from "../types";
import { DESIGN_AUDIT_SKILLS, designAuditorId } from "./designAuditors";
import { FRONTEND_REVIEWER_ID } from "./frontendReviewer";
import { UX_AUDITOR_ID } from "./uxAuditor";

const PROJECT = "project-1";

/** The fleet type templates' role presets: every template but the Frontend reviewer, which its own tests cover. */
const ROLE_TEMPLATES = AGENT_PRESET_TEMPLATES.filter((template) => template.id !== FRONTEND_REVIEWER_ID);
const full = (preset: (typeof ROLE_TEMPLATES)[number]["preset"]) => preset as Omit<AgentPreset, "id">;
const byId = (id: string) => full(AGENT_PRESET_TEMPLATES.find((template) => template.id === id)!.preset);

beforeEach(() => {
  saved.value = null;
});

describe("the role preset templates", () => {
  it("keep the Frontend reviewer first: the Settings page's tests open the first template", () => {
    expect(AGENT_PRESET_TEMPLATES[0]?.id).toBe(FRONTEND_REVIEWER_ID);
  });

  it("make Claude presets, and a stored one still reads as one: presets of the other CLIs leave them as they are", () => {
    for (const template of AGENT_PRESET_TEMPLATES) {
      expect(template.preset.agent, template.id).toBe("claude");
      expect(readAgentPreset({ id: "x", ...template.preset })?.agent, template.id).toBe("claude");
    }
    // A preset stored before presets had a CLI of their own reads as Claude's.
    expect(readAgentPreset({ id: "x", name: "Old" })?.agent).toBe("claude");
    expect(readAgentPreset({ id: "x", name: "Codex's", agent: "codex" })?.agent).toBe("codex");
    // A CLI that takes no part of a preset is none: the preset is left out of the read, kept aside.
    expect(readAgentPreset({ id: "x", name: "Aider's", agent: "aider" })).toBeUndefined();
  });

  it("are each listed once, under an id and a name no other takes whatever the case", () => {
    const ids = AGENT_PRESET_TEMPLATES.map((template) => template.id);
    const names = AGENT_PRESET_TEMPLATES.map((template) => template.preset.name.trim().toLowerCase());
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(names).size).toBe(names.length);
    expect(ROLE_TEMPLATES).toHaveLength(22);
  });

  it("are each a kit some fleet type's role runs on, and every role's kit is here", () => {
    const used = new Set(FLEET_TYPE_TEMPLATES.flatMap((template) => template.type.roles.map((role) => role.presetTemplateId)));
    for (const template of ROLE_TEMPLATES) expect(used.has(template.id), template.id).toBe(true);
    const ids = new Set(AGENT_PRESET_TEMPLATES.map((template) => template.id));
    for (const id of used) expect(ids.has(id!), String(id)).toBe(true);
  });
});

describe.each(ROLE_TEMPLATES.map((template) => [template.id, template] as const))("%s", (id, template) => {
  const preset = full(template.preset);

  it("says in one line of the messages what the role does, without a final period", () => {
    const line = template.description(agentPresetsMessages);
    expect(line.trim()).not.toBe("");
    expect(line).not.toMatch(/\.$/);
  });

  it("has a short line for the template menu: a few words, no period, the full line kept for the dialog", () => {
    const short = agentPresetsMessages.templateShorts[id];
    expect(short?.trim()).toBeTruthy();
    expect(short).not.toMatch(/\.$/);
    expect(short.split(/\s+/).length).toBeLessThanOrEqual(8);
    expect(short.length).toBeLessThan(template.description(agentPresetsMessages).length);
  });

  it("is Claude on the router's model, with an effort and a permission of its own, and nothing of the machine but its skills", () => {
    expect(preset.agent).toBe("claude");
    expect(preset.model).toBeNull();
    expect(EFFORT_LEVELS).toContain(preset.effort);
    expect(["edits", "work"]).toContain(preset.permission);
    expect(preset.plugins).toEqual([]);
    expect(preset.mcpServers).toEqual([]);
    expect(preset.subagents).toEqual([]);
    expect(preset.carriedMcpServers).toEqual([]);
  });

  it("turns on its role's skill alone, or none", () => {
    const auditor = DESIGN_AUDIT_SKILLS.find((skill) => designAuditorId(skill) === id);
    if (auditor) expect(preset.skills).toEqual([auditor]);
    else if (id === UX_AUDITOR_ID) expect(preset.skills).toEqual(["ux-audit"]);
    else expect(preset.skills).toEqual([]);
  });

  it("comes back unchanged through the stored form", () => {
    const stored = { id: "p1", ...preset };
    expect(readAgentPreset(JSON.parse(JSON.stringify(stored)))).toEqual(stored);
  });

  it("is added to a repo as an ordinary preset, once", async () => {
    const store = createAgentPresetsStore();
    const created = await store.getState().create(PROJECT, preset);
    const { id: createdId, ...rest } = created;
    expect(createdId).toMatch(/\S/);
    expect(rest).toEqual(preset);
    await expect(store.getState().create(PROJECT, preset)).rejects.toMatchObject({ code: "nameTaken" });
    expect(store.getState().list(PROJECT)).toHaveLength(1);
  });

  it("holds short instructions that end on report, with no code fence, template or machine path", () => {
    const text = preset.instructions;
    expect(text.length).toBeGreaterThan(800);
    expect(text.length).toBeLessThan(6_000);
    expect(text).toContain("report");
    expect(text).not.toMatch(/`|\$\{|[A-Za-z]:[\\/]|\/Users\//);
  });
});

describe("what the instructions hold", () => {
  it("has the verifier reject a fix that weakens the tests", () => {
    const text = byId("fix-verifier").instructions;
    expect(text).toContain("deletes, skips or disables a test");
    expect(text).toContain("loosens");
    expect(text).toContain("Commit nothing");
  });

  it("has the fixer commit its failing test before its fix, and never fix blind", () => {
    const text = byId("fixer").instructions;
    expect(text).toContain("Commit the test alone first");
    expect(text).toContain("Never fix blind");
  });

  it("stops an auditor whose skill is missing, rather than audit on nothing", () => {
    for (const skill of DESIGN_AUDIT_SKILLS) expect(byId(designAuditorId(skill)).instructions).toContain("status blocked");
    expect(byId(UX_AUDITOR_ID).instructions).toContain("status blocked");
  });

  it("keeps the harness and the scout's downloads out of the repo, and the real app unlaunched", () => {
    expect(byId("harness-engineer").instructions).toContain("never in the repo");
    expect(byId("harness-engineer").instructions).toContain("Never launch the project's real desktop app");
    expect(byId("skill-scout").instructions).toContain("never into the repo nor any .claude folder");
  });

  it("gives no shell to a role that only writes a report, and says nothing of committing but what the brief says", () => {
    for (const id of ["auditor-unslop", UX_AUDITOR_ID, "findings-summariser", "card-writer", "docs-fixer"]) {
      expect(byId(id).permission, id).toBe("edits");
      expect(byId(id).instructions, id).toContain("Commit only when your brief says to");
    }
  });
});
