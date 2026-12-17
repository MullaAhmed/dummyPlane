import { describe, expect, it } from "vitest";
import { isValidSkillName, skillNameFrom } from "./types";

describe("a skill's name", () => {
  it("follows the Agent Skills format: lowercase letters, digits and single hyphens", () => {
    for (const good of ["release-notes", "a", "x1", "deploy-2-prod"]) expect(isValidSkillName(good), good).toBe(true);
    for (const bad of ["", "Release", "-a", "a-", "a--b", "a_b", "a b", "a/b", "a".repeat(65)]) expect(isValidSkillName(bad), bad).toBe(false);
  });

  it("is made from free text as the nearest valid one", () => {
    expect(skillNameFrom("Release Notes!")).toBe("release-notes");
    expect(skillNameFrom("  Über  café ")).toBe("uber-cafe");
    expect(skillNameFrom("---")).toBe("");
    const long = skillNameFrom(`${"word ".repeat(20)}`);
    expect(long.length).toBeLessThanOrEqual(64);
    expect(long.endsWith("-")).toBe(false);
    expect(isValidSkillName(long)).toBe(true);
  });
});
