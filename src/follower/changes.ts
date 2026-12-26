/**
 * What this browser changes on the PC without its window: files, notes, the memory, skills, commits
 * (src-tauri/src/chat_client/app_bridge/changes.rs, which judges each). They go by this door alone: `./host`, through which
 * the parts shared with the window ask, still refuses all but reads. A save says which version it was made from.
 */
import type { ChangedFile } from "@/ipc/review";
import type { FullAutoState } from "@/ipc/fullAuto";
import type { RepoState } from "@/ipc/repo";
import type { WriteOutcome } from "@/ipc/studio";
import type { RemoveOutcome } from "@/notes/ipc";
import type { SkillCopyOutcome, SkillDeleteOutcome, SkillDraft, SkillSource, SkillWriteOutcome } from "@/skills/types";
import type { Link, Refusal } from "./link";
import { followerMessages } from "./messages";

/** A message to the PC has 1 MB at most, or the connection ends (`FROM_PAGE` in Rust); the rest of its frame is short. */
const MOST_BYTES = 1024 * 1024 - 1024;
/** Hooks and a push may take their time. */
const SLOW_MS = 10 * 60_000;

/** `kind`: Rust's, or the connection's (`unanswered`: whether it was done is not known). */
export class NotChanged extends Error {
  constructor(
    readonly kind: string,
    message: string,
  ) {
    super(message);
  }
}

let ask: Link["call"] | null = null;
/** The page's own connection, given by its start (`./boot`). */
export const changeWith = (link: Pick<Link, "call"> | null) => void (ask = link?.call ?? null);

async function change<T>(command: string, args: Record<string, unknown>, within?: number): Promise<T> {
  const t = followerMessages;
  if (!ask) throw new NotChanged("io", t.act.away);
  if (new TextEncoder().encode(JSON.stringify(args)).length > MOST_BYTES) throw new NotChanged("tooLarge", t.edit.tooLarge);
  try {
    return (await ask(command, args, within)) as T;
  } catch (error) {
    if (typeof error === "string") throw new NotChanged("text", error);
    const { kind, message } = error as Refusal;
    throw new NotChanged(kind, kind === "unanswered" ? t.edit.unanswered : kind === "io" ? t.act.away : message);
  }
}

/** Commits `files` as the person saw them in `seen`; the new commit's short hash. */
export function commit(projectId: string, seen: RepoState, files: readonly ChangedFile[], message: string): Promise<string> {
  const stamps = Object.fromEntries(files.flatMap(({ path }) => (path in seen.stamps ? [[path, seen.stamps[path]]] : [])));
  return change("repo_commit", { projectId, files, message, branch: seen.branch, stamps }, SLOW_MS);
}
/** To the target the button named, and nowhere else. */
export const push = (projectId: string, { branch, head }: RepoState, target: string) => change<null>("repo_push", { projectId, branch, target, head }, SLOW_MS);
export const switchTo = (projectId: string, branch: string) => change<null>("repo_switch", { projectId, branch }, SLOW_MS);
/** Only after the question. */
export const discard = (projectId: string, file: ChangedFile, stamp: string) => change<null>("repo_discard", { projectId, file, stamp }, SLOW_MS);

/** A file that is there: a browser makes none. */
export const saveFile = (projectId: string, path: string, content: string, expected: string) => change<WriteOutcome>("studio_write", { projectId, path, content, expected });
export const saveNote = (projectId: string, name: string, text: string, expected: string | null) => change<WriteOutcome>("notes_write", { projectId, name, text, expected });
export const removeNote = (projectId: string, name: string, expected: string) => change<RemoveOutcome>("notes_remove", { projectId, name, expected });
export const saveFact = (projectId: string, name: string, about: string, text: string, expected: string) => change<WriteOutcome>("memory_write_fact", { projectId, name, about, text, expected });
export const removeFact = (projectId: string, name: string, expected: string) => change<RemoveOutcome>("memory_remove_fact", { projectId, name, expected });
export const saveInstructions = (projectId: string, text: string, expected: string | null) => change<WriteOutcome>("memory_write_instructions", { projectId, text, expected });

export const saveSkill = (projectId: string, { name, description, body }: SkillDraft, expected: string | null) => change<SkillWriteOutcome>("skills_write", { projectId, name, description, body, expected });
export const removeSkill = (projectId: string, name: string, expected: string) => change<SkillDeleteOutcome>("skills_delete", { projectId, name, expected });
export const restoreSkill = (projectId: string, name: string, kept: string) => change<{ status: "restored" | "taken" }>("skills_restore", { projectId, name, kept });
export const copySkill = (projectId: string, name: string, from: SkillSource, to: SkillSource) => change<SkillCopyOutcome>("skills_copy", { projectId, name, from, to });

/** Off, never on. */
export const fullAutoOff = () => change<FullAutoState>("full_auto_turn_off", {});
