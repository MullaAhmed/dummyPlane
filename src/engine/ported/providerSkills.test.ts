/*
 * Cases ported from upstream v0.1.16, packages/client-runtime/src/providerSkills.test.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { describe, expect, it } from "vitest";
import { skillsOf } from "../together/tools";

const skill = (name: string, enabled = true, extra: Record<string, unknown> = {}) => ({ name, path: `/${name}/SKILL.md`, enabled, ...extra });
const config = (skills: unknown[], slashCommands: unknown[] = [], workspaceSnapshots: unknown[] = []) => ({ providers: [{ instanceId: "claudeAgent", skills, slashCommands, workspaceSnapshots }] });
const names = (all: { name: string }[]) => all.map((one) => one.name);

describe("a chat's skills and commands", () => {
  it("keeps a skill that is on when one of its name that is off comes first", () => {
    expect(skillsOf(config([skill("babysit", false), skill("babysit")]), "claudeAgent", null).skills).toEqual([skill("babysit")]);
  });

  it("lists no skill only the agent may start, and no command that is a skill's own", () => {
    const read = skillsOf(config([skill("review"), skill("hidden", true, { userInvocable: false })], [{ name: "Review" }, { name: "compact" }]), "claudeAgent", null);
    expect([names(read.skills), names(read.commands)]).toEqual([["review"], ["compact"]]);
  });

  it("reads the folder's own catalog once the engine has it, else the machine's", () => {
    const held = config([skill("global")], [{ name: "global" }], [{ cwd: "/work/a", skills: [skill("project")], slashCommands: [] }]);
    expect(names(skillsOf(held, "claudeAgent", "/work/a").skills)).toEqual(["project"]);
    expect(names(skillsOf(held, "claudeAgent", "/work/b").skills)).toEqual(["global"]);
  });

  it("has none for a provider the engine does not name", () => {
    expect(skillsOf(config([skill("a")]), "codex", null)).toEqual({ skills: [], commands: [] });
    expect(skillsOf(null, "claudeAgent", null)).toEqual({ skills: [], commands: [] });
  });
});
