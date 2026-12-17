import { defineMessages, plural } from "@/i18n";

/** What the agents' `skills` and `skill` tools say (src/skills/agentTool.ts). Text an agent reads keeps its periods. */
export const skillMessages = defineMessages({
  listDescription:
    "The project's skills: procedures for one kind of work, in dummyPlane's own folder (.dummyplane/skills) and the project's other skill folders (.agents/skills, .claude/skills, .codex/skills, .gemini/skills, .grok/skills). Each with what it is for. Read-only.",
  readDescription:
    "One skill of the project, whole: its SKILL.md, then where its folder is and the files beside it, to read with your own tools. Before you do work a skill covers, read it and follow it. Read-only: writing a skill is the user's.",
  name: "The skill's name, as skills lists it (without a dummyplane: prefix).",
  folder: "Optional: the folder, as skills lists it (dummyplane, agents, claude, codex, gemini or grok), when two folders hold a skill of that name. By default dummyPlane's own, else the first that has it.",
  noName: "name is required: a skill's name, as skills lists it.",
  badFolder: (folder: string) => `Unknown folder "${folder}": dummyplane, agents, claude, codex, gemini or grok.`,
  none: "This project has no skills yet. The user makes them in dummyPlane's Settings (Skills), or by accepting a suggestion.",
  header: (count: number) => `${plural(count, "skill", "skills")} in this project. Read one whole with skill (argument name, and folder when two folders hold that name).`,
  folderLine: (folder: string, key: string) => `${folder} (folder: ${key}):`,
  ownNote: "Agents whose CLI takes dummyPlane's skills as a plugin also find these as dummyplane:<name>.",
  skipped: (count: number) => `${plural(count, "folder", "folders")} left out: no readable SKILL.md, or past the limits.`,
  where: (path: string) => `Its folder: ${path}`,
  filesHeader: (count: number) => `${plural(count, "file", "files")} beside SKILL.md:`,
  cut: (shown: number) => `[cut: only the first ${shown} characters are shown]`,
});
