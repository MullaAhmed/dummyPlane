import { call } from "@/ipc/invoke";
import { runPluginAction, type PluginResult } from "@/plugins/ipc";
import type { UserActs } from "@/settings/userActs";
import type { SkillCopyOutcome, SkillWriteOutcome } from "@/skills/types";
import type { SaveAsUser } from "@/studio/studioStore";

/*
 * What the user saves in this app, counted as theirs: it needs no approval (docs/design/library.md, "What you save in
 * this app"). Rust counts only what the save changed, never what was waiting in the file. For a press of the user's
 * alone: `reach.test.ts` names every file that may import this one.
 */

/** Code Studio's Save. */
export const saveFileAsUser: SaveAsUser = (projectId, path, content, expected, shown) => call("library_save_file", { projectId, path, content, expected, shown });

/** Settings' own, given to its screens by the app's root. */
export const userActs: UserActs = {
  writeSkill: (projectId, { name, description, body }, expected = null) => call<SkillWriteOutcome>("library_save_skill", { projectId, name, description, body, expected }),
  copySkill: (projectId, name, from, to) => call<SkillCopyOutcome>("library_copy_skill", { projectId, name, from, to }),
  // Outside a project there is no setup to count it in.
  runPlugin: (where, action) =>
    where.projectId ? call<PluginResult>("library_run_plugin", { cli: where.cli, projectId: where.projectId, configDir: where.configDir ?? null, action }) : runPluginAction(where, action),
};
