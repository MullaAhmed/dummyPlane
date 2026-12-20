/**
 * "Remove the engine": its programs and its browser go, never the chats; the next chat downloads it again. Refused
 * while anything of a chat still runs, as removing the engine would end it. The Rust command judges the same by itself
 * (`src-tauri/src/commands/engine_remove.rs`), so that work begun after the question is not cut.
 */
import type { EngineInfo } from "@/ipc/engine";
import { engineRemoveDownloads, engineRunning } from "@/ipc/removeEngine";
import { chatStore } from "./chatStore";
import { connectEngine } from "./client";
import { messageOf } from "./connection";
import { firstShell } from "./engine";
import { engineGetting } from "./getting";
import { engineLink } from "./link";
import { isSettled } from "./reducer";
import { shellStore } from "./roster";
import { emptyShell } from "./shell";

/** A command a chat at rest left running, a dev server say: the list of chats' statuses does not tell of it. */
export interface BackgroundCommand {
  chat: string;
  command: string;
}

export interface AtWork {
  /** How many chats work or wait for an answer. */
  chats: number;
  commands: BackgroundCommand[];
}

/** Whether there is an engine to remove: where there is none, "Remove" is not offered. It starts nothing. */
export { engineOnThisPc } from "@/ipc/removeEngine";

/** Refused, and nothing removed. Neither a chat nor a command: the engine is being downloaded. */
export class EngineBusy extends Error implements AtWork {
  constructor(
    readonly chats: number,
    readonly commands: BackgroundCommand[] = [],
  ) {
    super(`engine-busy: ${JSON.stringify({ chats, commands })}`);
  }
}

/** An engine that does not say what it runs within this is left as it is. */
const LIST_LIMIT = 10_000;

type Rec = Record<string, unknown>;
const rec = (value: unknown): Rec => (typeof value === "object" && value !== null ? (value as Rec) : {});
const text = (value: unknown) => (typeof value === "string" && value ? value : undefined);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** What of these threads, as the engine lists them, still runs. */
export function atWork(threads: readonly unknown[]): AtWork {
  let chats = 0;
  const commands: BackgroundCommand[] = [];
  for (const thread of threads.map(rec)) {
    const status = text(thread.activityRunStatus) ?? text(thread.status) ?? "idle";
    const tasks = list(thread.pendingBackgroundTasks).map(rec);
    const working = thread.pendingRuntimeRequest != null || (status !== "idle" && !isSettled(status)) || tasks.some((task) => task.kind === "subagent");
    if (working) chats += 1;
    for (const task of tasks.filter((one) => one.kind !== "subagent")) {
      commands.push({ chat: text(thread.title) ?? "", command: text(task.command) ?? text(task.description) ?? text(task.taskId) ?? String(task.kind) });
    }
  }
  return { chats, commands };
}

/** Asked of the engine itself. Archiving ends what a chat left running (seen on the engine), within some seconds: the
 * archived chats are read all the same, for what has not ended yet. */
async function runningNow({ url, token }: EngineInfo): Promise<AtWork> {
  const connection = engineLink.connection ?? (await connectEngine(url, token));
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("engine-failed: the list of chats did not come")), LIST_LIMIT);
    });
    const [first, archived] = await Promise.race([Promise.all([firstShell(connection), connection.call("orchestration.getArchivedShellSnapshot", {})]), late]);
    const shell = rec(rec(first).snapshot ?? first);
    if (!Array.isArray(shell.threads)) throw new Error("engine-failed: the list of chats could not be read");
    return atWork([...shell.threads, ...list(rec(archived).threads)]);
  } finally {
    clearTimeout(timer);
    // One opened here for this alone: the app's own is let go by the removal.
    if (connection !== engineLink.connection) connection.close();
  }
}

/** The command's own refusal, read back. */
function refusedBy(error: unknown): EngineBusy | null {
  const found = /^engine-busy: (\{.*\})$/s.exec(messageOf(error));
  if (!found) return null;
  const said = rec(JSON.parse(found[1]));
  return new EngineBusy(Number(said.chats) || 0, list(said.commands) as BackgroundCommand[]);
}

/**
 * Resolves with the folders that stayed because something uses them: none when all is gone. Rejects, and removes
 * nothing, with `EngineBusy` while a chat or a command of one runs, and when the engine cannot say whether any does.
 */
export async function removeEngine(): Promise<string[]> {
  if (engineGetting.getState().now) throw new EngineBusy(0);
  const running = await engineRunning();
  if (running) {
    const { chats, commands } = await runningNow(running);
    if (chats || commands.length) throw new EngineBusy(chats, commands);
  }
  // Let go first: a connection that is merely lost is taken up again, and that downloads the engine.
  engineLink.release();
  try {
    const left = await engineRemoveDownloads();
    // A list kept would have the worktrees page ask the engine for its archived chats, and so start it.
    shellStore.setState({ shell: emptyShell });
    // Each open chat says so, not that the engine is being reached again. A deleted one stays deleted.
    const { links, setLink } = chatStore.getState();
    for (const [nodeId, link] of Object.entries(links)) if (link.state !== "gone") setLink(nodeId, { state: "removed" });
    return left;
  } catch (error) {
    // The engine stays: the app takes it up again.
    engineLink.want();
    throw refusedBy(error) ?? error;
  }
}
