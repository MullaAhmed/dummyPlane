import { createStore } from "zustand/vanilla";
import { openLibrary } from "@/libraryPage/libraryPageStore";

/**
 * The folder whose waiting things the person asked to see, until the Library shows them: the one of the agent whose line
 * was pressed, as a worktree holds its own version of the project's files. Null: nobody asks.
 */
export const waitingAsked = createStore<{ folder: string | null }>()(() => ({ folder: null }));

/** Library > Shared, at what waits in `folder`. The Library listens: the canvas and the chats know nothing of it. */
export function showWhatWaits(folder: string) {
  waitingAsked.setState({ folder });
  openLibrary("shared");
}
