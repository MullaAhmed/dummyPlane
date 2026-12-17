import { beforeEach, expect, it, vi } from "vitest";
import { skillsIntentStore } from "@/skills/skillsIntentStore";
import { isValidSkillName, MAX_SKILL_DESCRIPTION } from "@/skills/types";
import { openNewSkill } from "./skillsAdapter";

vi.mock("@/settings/settingsStore", () => ({ openSettings: vi.fn(async () => {}) }));

beforeEach(() => skillsIntentStore.setState({ intent: null }));

const opened = () => {
  const { intent } = skillsIntentStore.getState();
  if (intent?.kind !== "new") throw new Error("no new skill asked for");
  return intent.draft;
};

it("opens a skill as the format takes it: a valid name, a description within its limit, the body as it is", () => {
  const body = "Steps\n".repeat(1_000);
  openNewSkill("p1", { name: "Réponses: Release Notes!", description: "d".repeat(MAX_SKILL_DESCRIPTION + 50), body });
  expect(opened().name).toBe("reponses-release-notes");
  expect(isValidSkillName(opened().name)).toBe(true);
  expect(opened().description).toHaveLength(MAX_SKILL_DESCRIPTION);
  expect(opened().body).toBe(body);
});

it("never cuts a description in the middle of a character", () => {
  openNewSkill("p1", { name: "a", description: `${"d".repeat(MAX_SKILL_DESCRIPTION - 1)}🚀`, body: "" });
  expect(opened().description).toBe("d".repeat(MAX_SKILL_DESCRIPTION - 1));
});
