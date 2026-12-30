/*
 * The Settings sections' ids, apart from their list (`sections.tsx`). The store that opens a section is reached by what
 * agents run, and the list loads screens they must never reach (`library/reach.test.ts`, which counts type imports too). The kits an agent starts from are the Library's (`libraryPage/`).
 */
export type SettingsSectionId = "general" | "themes" | "chat" | "agents" | "worktrees" | "web-access" | "menus" | "archive";
