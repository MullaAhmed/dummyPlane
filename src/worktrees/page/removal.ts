import { toast } from "sonner";
import { createStore } from "zustand";
import { toastError } from "@/lib/errorToast";
import { worktreeRemove, type Offer, type Removal } from "../ipc";
import { worktreesMessages as t } from "./messages";

export interface RemovalState {
  /** The project whose worktrees these are. */
  project: string;
  /** How many are being removed now; 0 once it ended. */
  running: number;
  /** How it ended, until it is put away. */
  ended: { removal: Removal } | { error: unknown } | null;
}

/** The last removal. Outside React: it takes as long as the disk does, and the person may leave Settings meanwhile. */
export const removalStore = createStore<{ state: RemovalState | null; shown: boolean }>()(() => ({ state: null, shown: false }));

/**
 * Removes `chosen`, offers as the person saw them in the confirmation and said yes to: called from its button alone. The
 * app checks each again. The page says how it ended; a toast does once the person left it.
 */
export async function removeWorktrees(project: string, base: string, chosen: Offer[]): Promise<void> {
  if (chosen.length === 0 || (removalStore.getState().state?.running ?? 0) > 0) return;
  removalStore.setState({ state: { project, running: chosen.length, ended: null } });
  const end = (ended: RemovalState["ended"]) => removalStore.setState({ state: { project, running: 0, ended } });
  try {
    const removal = await worktreeRemove(project, base, chosen);
    end({ removal });
    if (!removalStore.getState().shown) toast.success(endedWords(removal));
  } catch (error) {
    console.warn("worktrees not removed", error);
    end({ error });
    if (!removalStore.getState().shown) toastError(t.stopped, { error });
  }
}

export const endedWords = ({ removed, kept }: Removal): string => [removed.length > 0 ? t.done.removed(removed.length) : t.done.none, ...(kept.length > 0 ? [t.done.left(kept.length)] : [])].join(" · ");

export const putAway = () => removalStore.setState({ state: null });

const KEPT_REFS = "refs/dummyplane/kept/";

/** The one git command that brings a kept commit back on a branch of its own: the same as the app's (`commits::bring_back`). */
export const bringBack = (ref: string): string => `git branch rescued-${(ref.startsWith(KEPT_REFS) ? ref.slice(KEPT_REFS.length) : ref).replace(/\//g, "-")} ${ref}`;
