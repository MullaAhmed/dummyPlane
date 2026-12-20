/**
 * The engine's list of every chat, opened here or not (`orchestration.subscribeShell`): one row per chat, enough to say
 * where it stands without following its thread. Read defensively, as the thread stream is (`./reducer.ts`).
 */

/** One chat of the list: the fields dummyPlane reads of the engine's row. */
export interface ChatRow {
  id: string;
  projectId: string;
  title: string;
  /** `idle`, or its latest run's status. */
  status: string;
  /** The run that works, when one does. */
  activeRunId: string | null;
  /** What it waits on the person for. */
  pendingRequest: { id: string; kind: string } | null;
  /** Why its latest run failed. */
  lastError: string | null;
  updatedAt: string;
}

export interface Shell {
  /** Items at or under it are in the rows already. -1 until the first full list came. */
  sequence: number;
  rows: Readonly<Record<string, ChatRow>>;
  /** A change came for a chat that is not here: something was missed, and the whole list must be read again. */
  missed: boolean;
}

export const emptyShell: Shell = { sequence: -1, rows: {}, missed: false };

/** One item of the list's stream applied. A row nothing changed in keeps its object, and so does the whole list. */
export function applyShellItem(_shell: Shell, _item: unknown): Shell {
  throw new Error("applyShellItem is not written yet");
}
