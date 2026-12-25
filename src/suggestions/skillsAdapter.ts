import { cutWhole } from "@/lib/cut";
import { listProjectSkills } from "@/skills/ipc";
import { showNewSkill } from "@/skills/skillsIntentStore";
import { MAX_SKILL_DESCRIPTION, skillNameFrom, type SkillDraft } from "@/skills/types";

/**
 * The one place suggestions reach the project's skills store (`src/skills/`, docs/design/skills.md): an accepted skill
 * opens Settings › Skills on a new skill filled in, and a suggested name is compared with the skills that exist.
 */

/**
 * Opens Settings › Skills on a new skill filled in from `draft`, for the user to save: its name one the format takes and
 * its description within its limit, so it can be saved as it opens. `onSaved`: told once the user saves it.
 */
export const openNewSkill = (projectId: string, draft: SkillDraft, onSaved?: () => void): void =>
  showNewSkill(projectId, { name: skillNameFrom(draft.name), description: cutWhole(draft.description, MAX_SKILL_DESCRIPTION), body: draft.body }, onSaved);

/** The names of the project's skills, every folder's, lowercase; none when they cannot be read. */
export async function projectSkillNames(projectId: string): Promise<string[]> {
  try {
    return (await listProjectSkills(projectId)).skills.map((skill) => skill.name.toLowerCase());
  } catch {
    return [];
  }
}
