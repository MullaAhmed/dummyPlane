/*
 * The project's skills (docs/design/skills.md): dummyPlane's own, in `.dummyplane/skills/<name>/SKILL.md`, which every
 * agent of the project gets whatever its CLI, and those the project keeps in the CLIs' own folders (`.agents/skills/`,
 * `.claude/skills/`, `.codex/skills/`, `.gemini/skills/`, `.grok/skills/`), listed and read, never changed but by the
 * user's copy.
 * Mirrors Rust's `skills.rs`.
 */

/** Where a skill lives: dummyPlane's own folder, or one CLI's folder in the project. */
export type SkillSource = "dummyplane" | "agents" | "claude" | "codex" | "gemini" | "grok";

/** The folders a skill can live in, in the order the Settings section lists them: dummyPlane's first. */
export const SKILL_SOURCES: readonly SkillSource[] = ["dummyplane", "agents", "claude", "codex", "gemini", "grok"];

/** Each source's folder in the project, as the user sees it. Mirrors `skills::Source::folder`. */
export const SKILL_FOLDERS: Record<SkillSource, string> = {
  dummyplane: ".dummyplane/skills",
  agents: ".agents/skills",
  claude: ".claude/skills",
  codex: ".codex/skills",
  gemini: ".gemini/skills",
  grok: ".grok/skills",
};

/** A skill as the list shows it. */
export interface ProjectSkill {
  /** Its folder's name: what a CLI calls it, and what every call here names it by. */
  name: string;
  /** Its front matter's `description`: when an agent should use it. Empty when it has none. */
  description: string;
  source: SkillSource;
  /** Files beside its SKILL.md (scripts, references): a copy takes them too. */
  extraFiles: number;
}

/** `skipped`: folders left out, with no readable SKILL.md, a refused name, or past the limits. */
export interface SkillList {
  skills: ProjectSkill[];
  skipped: number;
}

/** A skill read whole: its SKILL.md split in front matter and body, and the file's version for a later write. */
export interface OpenedSkill extends ProjectSkill {
  body: string;
  /** The whole SKILL.md, front matter included. */
  text: string;
  version: string;
  /** The files beside SKILL.md, relative to its folder, with forward slashes. */
  files: string[];
  /** Its folder on the disk. */
  path: string;
}

/** What a new or edited skill of dummyPlane's own is made of: dummyPlane writes the SKILL.md from it. */
export interface SkillDraft {
  name: string;
  description: string;
  body: string;
}

/** `disk`: the version found instead of the expected one; null when the skill is gone. */
export type SkillWriteOutcome = { status: "saved"; version: string } | { status: "conflict"; disk: string | null };

/** `disk`: the version found instead of the expected one; null when the skill is already gone. */
export type SkillDeleteOutcome = { status: "deleted"; kept: string } | { status: "conflict"; disk: string | null };

/** A copy refused because the target folder already holds a skill of that name. */
export type SkillCopyOutcome = { status: "copied"; files: number } | { status: "exists" };

/** Longest name and description the Agent Skills format allows (agentskills.io), which every focus CLI reads. */
export const MAX_SKILL_NAME = 64;
export const MAX_SKILL_DESCRIPTION = 1024;

/**
 * A skill's name as the Agent Skills format wants it: lowercase letters, digits and single hyphens, neither first nor
 * last. Mirrors `skills::is_valid_name`.
 */
export function isValidSkillName(name: string): boolean {
  return name.length > 0 && name.length <= MAX_SKILL_NAME && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(name);
}

/** A name typed freely ("Release Notes!") as the nearest valid one ("release-notes"); empty when nothing is left. */
export function skillNameFrom(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_SKILL_NAME)
    .replace(/-+$/, "");
}
