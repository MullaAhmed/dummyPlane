import { createContext, useContext } from "react";
import { SKILL_FOLDERS, type SkillSource } from "./types";

/*
 * Which of the project's skills agents start without, as they wait for the user's approval. The app's root reads it from
 * the Library and hands it in (`App.tsx`), never by an import: Settings is reached from the agents' tools, which must not
 * find the Library (docs/design/library.md). With no reader, nothing is said of it.
 */

export interface SkillWait {
  /** The skill's folder, as `.dummyplane/skills/release-notes`. */
  path: string;
  /** It cannot be checked, so it cannot be approved either: it is left out until it is repaired. */
  held: boolean;
}

export type ReadSkillWaits = (projectId: string) => Promise<SkillWait[]>;

export const SkillWaits = createContext<ReadSkillWaits | null>(null);

export const useSkillWaitsReader = () => useContext(SkillWaits);

export const waitOf = (waits: readonly SkillWait[], source: SkillSource, name: string): SkillWait | undefined =>
  waits.find((wait) => wait.path === `${SKILL_FOLDERS[source]}/${name}`);
