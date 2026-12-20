/** "Remove the engine": its programs and its browser go, never the chats; the next chat downloads it again. */
import type { EngineInfo } from "@/ipc/engine";
import { engineRemoveDownloads, engineRunning } from "@/ipc/removeEngine";
import { connectEngine } from "./client";
import { firstShell } from "./engine";
import { engineGetting } from "./getting";
import { engineLink } from "./link";
import { isSettled } from "./reducer";
import { shellStore } from "./roster";
import { applyShellItem, emptyShell } from "./shell";

/** Refused: `chats` of them work now; 0, the engine is being downloaded. */
export class EngineBusy extends Error {
  constructor(readonly chats: number) {
    super(`engine-busy: ${chats}`);
  }
}

/** An engine that does not say which chats work within this is left as it is. */
const LIST_LIMIT = 10_000;

/** The chats that work or wait for an answer, as the engine itself lists them. */
async function chatsAtWork({ url, token }: EngineInfo): Promise<number> {
  const connection = engineLink.connection ?? (await connectEngine(url, token));
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("engine-failed: the list of chats did not come")), LIST_LIMIT);
    });
    const shell = applyShellItem(emptyShell, await Promise.race([firstShell(connection), late]));
    if (shell.sequence < 0) throw new Error("engine-failed: the list of chats could not be read");
    return Object.values(shell.rows).filter((row) => row.pendingRequest || (row.status !== "idle" && !isSettled(row.status))).length;
  } finally {
    clearTimeout(timer);
    // One opened here for this alone: the app's own is let go below.
    if (connection !== engineLink.connection) connection.close();
  }
}

/**
 * Resolves with the folders that stayed because something uses them: none when all is gone. Rejects, and removes
 * nothing, with `EngineBusy` while a chat works, and when the engine cannot say whether one does.
 */
export async function removeEngine(): Promise<string[]> {
  if (engineGetting.getState().now) throw new EngineBusy(0);
  const running = await engineRunning();
  if (running) {
    const chats = await chatsAtWork(running);
    if (chats) throw new EngineBusy(chats);
  }
  // Let go first: a connection that is merely lost is taken up again, and that downloads the engine.
  engineLink.release();
  // A list kept would have the worktrees page ask the engine for its archived chats, and so start it.
  shellStore.setState({ shell: emptyShell });
  return engineRemoveDownloads();
}
