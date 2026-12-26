/**
 * What a browser changed without the window: a file, a note, the memory, a skill, a commit. Rust made it and says so
 * (src-tauri/src/chat_client/app_bridge/changes.rs). Here the window catches up with the disk, and tells the person who
 * changed what, with its Undo: the one an agent's own change of the same thing has. An Undo writes from the version the
 * browser made, so what was changed again since stays.
 */
import type { UndoOutcome } from "@/agents/agentChanges";
import { errorDetail } from "@/lib/errorToast";
import { studioWrite } from "@/ipc/studio";
import { undoForgotten, undoSaved } from "@/memory/agentTool";
import { memoryWriteInstructions, type Fact } from "@/memory/ipc";
import { memoryChanged } from "@/memory/memoryStore";
import { undoDeleted, undoWritten } from "@/notes/agentTool";
import { lookAtNotes } from "@/notes/notesSession";
import { deleteProjectSkill, restoreProjectSkill, writeProjectSkill } from "@/skills/ipc";
import { reloadSkills } from "@/skills/skillsStore";
import { SKILL_FOLDERS, type SkillSource } from "@/skills/types";
import { workspacesOfProject } from "@/store/places";
import { projectsStore } from "@/store/projects";
import { lookAtFiles } from "@/studio/studioStore";
import { actMessages } from "./acts/messages";
import type { Browser } from "./acts/run";
import { tellDone } from "./acts/tell";

/** As `Done` in Rust. `before`: what was there, null when there was nothing. `version`: the one the change made. */
export type Changed =
  | { did: "committed"; projectId: string; hash: string }
  | { did: "pushed"; projectId: string; target: string }
  | { did: "switched"; projectId: string; branch: string }
  | { did: "discarded"; projectId: string; path: string }
  | { did: "fileSaved"; projectId: string; path: string; before: string; version: string }
  | { did: "noteSaved"; projectId: string; name: string; before: string | null; version: string }
  | { did: "noteRemoved"; projectId: string; name: string; text: string }
  | { did: "factSaved"; projectId: string; before: Fact; version: string }
  | { did: "factRemoved"; projectId: string; fact: Fact }
  | { did: "instructionsSaved"; projectId: string; before: string | null; version: string }
  /** `before`: its description, then its text. */
  | { did: "skillSaved"; projectId: string; name: string; before: [string, string] | null; version: string }
  | { did: "skillDeleted"; projectId: string; name: string; kept: string }
  | { did: "skillRestored"; projectId: string; name: string }
  | { did: "skillCopied"; projectId: string; name: string; to: SkillSource }
  | { did: "fullAutoOff" };

type Undo = () => Promise<UndoOutcome>;

interface Told {
  what: string;
  did: string;
  undo?: Undo;
}

const t = actMessages;

/** An Undo that failed says why: it never throws. */
const trying =
  (work: Undo): Undo =>
  () =>
    work().catch((error: unknown): UndoOutcome => ({ done: false, why: errorDetail(error) || t.failed }));

/** A write back, over the version the browser made alone. */
const back = (write: () => Promise<{ status: string }>, after: () => void): Undo =>
  trying(async () => {
    const { status } = await write();
    after();
    return status === "conflict" ? { done: false, why: t.changedSince } : { done: true };
  });

function toldOf(change: Exclude<Changed, { did: "fullAutoOff" }>): Told {
  const { projectId } = change;
  const project = projectsStore.getState().projects.find(({ id }) => id === projectId)?.name ?? "";
  switch (change.did) {
    case "committed":
      return { what: project, did: t.told.committed(change.hash) };
    case "pushed":
      return { what: project, did: t.told.pushed(change.target) };
    case "switched":
      return { what: project, did: t.told.switched(change.branch) };
    case "discarded":
      return { what: change.path, did: t.told.discarded };
    case "fileSaved": {
      const { path, before, version } = change;
      return { what: path, did: t.told.fileSaved, undo: back(() => studioWrite(projectId, path, before, version), () => lookAtFiles(projectId)) };
    }
    case "noteSaved": {
      const { name, version, before } = change;
      const undo = async () => {
        const outcome = await undoWritten(projectId, name, version, before);
        lookAtNotes(projectId);
        return outcome;
      };
      return { what: name, did: t.told.noteSaved, undo: trying(undo) };
    }
    case "noteRemoved": {
      const { name, text } = change;
      const undo = async () => {
        const outcome = await undoDeleted(projectId, name, text);
        lookAtNotes(projectId);
        return outcome;
      };
      return { what: name, did: t.told.noteRemoved, undo: trying(undo) };
    }
    case "factSaved": {
      const { before, version } = change;
      return { what: before.name, did: t.told.factSaved, undo: () => undoSaved(projectId, before.name, version, before) };
    }
    case "factRemoved":
      return { what: change.fact.name, did: t.told.factRemoved, undo: () => undoForgotten(projectId, change.fact) };
    case "instructionsSaved": {
      const { before, version } = change;
      return { what: project, did: t.told.instructionsSaved, undo: back(() => memoryWriteInstructions(projectId, before ?? "", version), () => memoryChanged(projectId)) };
    }
    case "skillSaved": {
      const { name, before, version } = change;
      const write = () => (before ? writeProjectSkill(projectId, { name, description: before[0], body: before[1] }, version) : deleteProjectSkill(projectId, name, version));
      return { what: name, did: t.told.skillSaved, undo: back(write, () => void reloadSkills(projectId)) };
    }
    case "skillDeleted": {
      const { name, kept } = change;
      const undo = async (): Promise<UndoOutcome> => {
        const { status } = await restoreProjectSkill(projectId, name, kept);
        void reloadSkills(projectId);
        return status === "restored" ? { done: true } : { done: false, why: t.skillTaken };
      };
      return { what: name, did: t.told.skillDeleted, undo: trying(undo) };
    }
    case "skillRestored":
      return { what: change.name, did: t.told.skillRestored };
    case "skillCopied":
      return { what: change.name, did: t.told.skillCopied(SKILL_FOLDERS[change.to]) };
  }
}

export function browserChanged(browser: Browser, change: Changed): void {
  if (change.did === "fullAutoOff") return tellDone(browser, { workspaceId: "", what: t.fullAuto, did: t.told.fullAutoOff });
  const { projectId, did } = change;
  if (did.startsWith("skill")) void reloadSkills(projectId);
  else if (did.startsWith("note")) lookAtNotes(projectId);
  else if (did.startsWith("fact") || did.startsWith("instructions")) memoryChanged(projectId);
  // A switch or a discard rewrites files too.
  else lookAtFiles(projectId);
  // On a canvas of its project, so that the line in the notifications says which.
  tellDone(browser, { workspaceId: workspacesOfProject(projectId)[0]?.id ?? "", ...toldOf(change) });
}
