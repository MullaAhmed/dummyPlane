/*
 * The Settings sections' ids, apart from their list (`sections.tsx`). The store that opens a section is reached by what
 * agents run, and the list loads screens they must never reach (`library/reach.test.ts`, which counts type imports too).
 */
export type SettingsSectionId = "general" | "themes" | "agents" | "agent-presets" | "fleets" | "skills" | "plugins" | "library" | "worktrees" | "web-access" | "menus";
