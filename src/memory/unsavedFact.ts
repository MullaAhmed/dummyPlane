/*
 * A fact being corrected in Memory › Learned and not saved yet, kept outside its row: the row is unmounted as soon as
 * another tab or view is shown, a search or a subject hides it, or its fact is rewritten, and the text went with it. In
 * memory only: closing dummyPlane forgets it.
 */

export interface UnsavedFact {
  /** The field the keyboard was opened on. */
  field: "text" | "about";
  text: string;
  subject: string;
  /** The version of the fact the edit was made on. */
  version: string;
}

const drafts = new Map<string, UnsavedFact>();
const key = (projectId: string, name: string) => `${projectId}\n${name}`;

export const unsavedFact = (projectId: string, name: string): UnsavedFact | undefined => drafts.get(key(projectId, name));

export const keepUnsavedFact = (projectId: string, name: string, draft: UnsavedFact): void => void drafts.set(key(projectId, name), draft);

/** Saved or given up. */
export const dropUnsavedFact = (projectId: string, name: string): void => void drafts.delete(key(projectId, name));

/** Forgets them all (tests). */
export const resetUnsavedFacts = (): void => drafts.clear();
