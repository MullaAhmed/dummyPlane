/**
 * A Claude Code session carried into a chat of the engine (t3 0.1.16, probed: D:/temp/test-app-bugs/agents-are-chats/
 * probe-import). The engine imports the sessions of a whole project at once (`agentSessions.import`: the last 30 days, the
 * 100 newest, its worktrees' too), each as a thread `import:<instance>:<session id>` that resumes the same session file at
 * its next turn. It brings them in full access, on the plain Claude instance, which has none of dummyPlane's guard: so a
 * thread is only shown once its mode is set and it stands on a kit (`gateThread`, `./imports.ts`), and the others the
 * import took are held back and archived (an archived one stays out of later imports; a deleted one would come back).
 */
import { claudeSessionTouch } from "@/ipc/claudeSessions";
import { messages } from "@/i18n";
import type { ChatMode } from "@/nodes/types";
import { modeSettings } from "./chatMode";
import { messageOf, type EngineConnection, type EngineStream } from "./connection";
import { chatKit, ensureProject, modelSelection } from "./engine";
import { engineLink as link } from "./link";
import { engineMessages } from "./messages";
import { isGating, isImported } from "./imports";
import { applyShellItem, emptyShell } from "./shell";
import type { KitChoices, KitShape } from "@/ipc/engine";
import type { Switches } from "@/agents/engineModels";
import { workplaceOf } from "./workplace";

/** How long a carry-over waits for the engine to be reached. */
const CONNECT_MS = 60_000;

/** The engine's connection, once it is reached: wanted from now on, as a chat wants it. Rejects past `ms`. */
export function connected(ms = CONNECT_MS): Promise<EngineConnection> {
  link.want();
  const now = link.connection;
  if (now) return Promise.resolve(now);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      stop();
      reject(new Error(messages(engineMessages).carry.noEngine));
    }, ms);
    const stop = link.onChange(() => {
      const connection = link.connection;
      if (!connection) return;
      clearTimeout(timer);
      stop();
      resolve(connection);
    });
  });
}

/** One command of thread `threadId`. */
const command = (connection: EngineConnection, threadId: string, what: Record<string, unknown>) =>
  connection.call("orchestration.dispatchCommand", { ...what, commandId: crypto.randomUUID(), threadId });

/** The threads of the engine: those open, and those archived. */
export interface ThreadIds {
  open: Set<string>;
  archived: Set<string>;
}

/** The ids of every thread of the engine, open and archived. */
export async function threadIds(connection: EngineConnection): Promise<ThreadIds> {
  const open = new Promise<string[]>((resolve, reject) => {
    const stream = connection.stream("orchestration.subscribeShell", {}, (item) => {
      const shell = applyShellItem(emptyShell, item);
      // Anything but a snapshot holds no list.
      if (shell.sequence < 0) return;
      resolve(Object.keys(shell.records));
      queueMicrotask(() => stream.cancel());
    });
    stream.done.then(() => reject(new Error("The engine sent no list")), reject);
  });
  const [now, archived] = await Promise.all([open, connection.call<{ threads?: { id?: unknown }[] }>("orchestration.getArchivedShellSnapshot", {})]);
  return { open: new Set(now), archived: new Set((archived.threads ?? []).flatMap(({ id }) => (typeof id === "string" ? [id] : []))) };
}

/** Whether `threadId` is the engine's import of Claude session `sessionId`, on whichever instance owns its home. */
export const isImportOf = (threadId: string, sessionId: string) => isImported(threadId) && threadId.endsWith(`:${sessionId}`);

/** The engine's import of session `sessionId`, open or archived, if it holds one. */
export const importOf = (ids: ThreadIds, sessionId: string): string | undefined => [...ids.open, ...ids.archived].find((id) => isImportOf(id, sessionId));

/** The threads given to a carry-over since the app started, unless it gave them up: no other import holds them back. */
const kept = new Set<string>();

/** The sessions being carried over now: an import run for another one must not hold their threads back. */
const wanted = new Set<string>();
const isWanted = (threadId: string) => isGating(threadId) || [...wanted].some((sessionId) => isImportOf(threadId, sessionId));

/**
 * Runs the engine's import of project `projectId` until session `sessionId` is in. It takes the 100 newest sessions of the
 * project, the newest first and one at a time (t3 0.1.16, AgentSessionImporter.ts), which is gigabytes to read on a busy
 * project (16 to 36 s measured); the one asked for was just touched, so it comes first. Its thread is seen before the
 * engine has kept how to resume it, so the import is stopped only at the next thread it brings: the first is whole then.
 */
async function importUntil(connection: EngineConnection, projectId: string, sessionId: string, before: ThreadIds): Promise<void> {
  let run: EngineStream | undefined;
  let shell = emptyShell;
  /** How many threads the import had brought when the session's was first seen among them. */
  let atOurs: number | undefined;
  const watch = connection.stream("orchestration.subscribeShell", {}, (item) => {
    shell = applyShellItem(shell, item);
    if (shell.sequence < 0) return;
    const brought = Object.keys(shell.records).filter((id) => isImported(id) && !before.open.has(id) && !before.archived.has(id));
    if (atOurs !== undefined && brought.length > atOurs) run?.cancel();
    else if (atOurs === undefined && brought.some((id) => isImportOf(id, sessionId))) atOurs = brought.length;
  });
  // Without it the import is only longer.
  watch.done.catch(() => undefined);
  try {
    run = connection.stream("agentSessions.import", { projectId }, () => undefined);
    await run.done;
  } finally {
    watch.cancel();
  }
}

/** How long after an import was stopped the thread it was writing is looked for. */
export const LATE_MS = 5000;

/** Holds back a thread that a stopped import wrote after its list was read. Logged at most: such a thread is in no list. */
function holdBackLate(connection: EngineConnection, before: ThreadIds, bound: (threadId: string) => boolean) {
  setTimeout(() => {
    if (connection.closed) return;
    void threadIds(connection)
      .then((now) => holdBack(connection, [...now.open].filter((id) => isImported(id) && !before.open.has(id) && !before.archived.has(id) && !bound(id) && !isWanted(id) && !kept.has(id))))
      .catch((error: unknown) => console.warn("imports not looked for again", messageOf(error)));
  }, LATE_MS);
}

/** What `importSession` brought in. */
export interface Imported {
  /** The session's thread; none when the import missed it (`NotImported` is for the caller to raise, the others still held back). */
  threadId?: string;
  /** Whether that thread is archived still (one held back before that could not be taken out: `thread.unarchive` after its gate). */
  archived: boolean;
  /** The engine project it belongs to. */
  projectId: string;
  /** The other sessions of the project the same import brought in: for the caller to hold back (`holdBack`). */
  others: string[];
}

/** The import missed the session: too old for the engine even after a touch, or written where the engine does not look. */
export class NotImported extends Error {
  constructor() {
    super(messages(engineMessages).carry.notImported);
  }
}

/**
 * Claude session `sessionId`, of folder `cwd`, as a thread of the engine: its transcript made recent first (Claude does
 * so itself at each `--resume`), then its project scanned and imported. An import held back earlier, when another session
 * of the project was carried, is archived with what the conversation held then: it is deleted first, so the import
 * brings it again with all it holds now (the transcript is Claude's, untouched; an archived import is skipped, a deleted
 * one comes back). `bound` says whether a thread is a chat of a node already: that one is never touched.
 */
export async function importSession(connection: EngineConnection, sessionId: string, cwd: string, bound: (threadId: string) => boolean): Promise<Imported> {
  wanted.add(sessionId);
  try {
    return await importOne(connection, sessionId, cwd, bound);
  } finally {
    // The caller marks its thread as being gated as soon as it hears of it.
    setTimeout(() => wanted.delete(sessionId));
  }
}

async function importOne(connection: EngineConnection, sessionId: string, cwd: string, bound: (threadId: string) => boolean): Promise<Imported> {
  const { project } = await workplaceOf(cwd);
  const projectId = await ensureProject(connection, project);
  const before = await threadIds(connection);
  const stale = importOf(before, sessionId);
  if (stale && before.archived.has(stale) && !bound(stale)) {
    await command(connection, stale, { type: "thread.delete" });
    before.archived.delete(stale);
  }
  // Just before the scan, which is what orders the import: the newest comes first.
  await claudeSessionTouch(sessionId).catch(() => false);
  // The engine's scan keeps what it found: a session written since is only seen after a scan.
  await connection.call("agentSessions.scan", {});
  await importUntil(connection, projectId, sessionId, before);
  holdBackLate(connection, before, bound);
  const after = await threadIds(connection);
  const threadId = importOf(after, sessionId);
  const known = (id: string) => before.open.has(id) || before.archived.has(id);
  const others = [...after.open].filter((id) => id !== threadId && isImported(id) && !known(id) && !bound(id) && !isWanted(id) && !kept.has(id));
  if (threadId) kept.add(threadId);
  return { threadId, archived: threadId !== undefined && after.archived.has(threadId), projectId, others };
}

/**
 * The sessions an import brought besides the one asked for: asking before they act, should anything ever start them, and
 * archived, out of every list and out of the next imports. Each one that cannot be is logged: the next ones still are.
 */
export async function holdBack(connection: EngineConnection, threadIds: readonly string[]): Promise<void> {
  for (const threadId of threadIds) {
    kept.delete(threadId);
    try {
      await command(connection, threadId, { type: "thread.runtime-mode.set", runtimeMode: "approval-required" });
      await command(connection, threadId, { type: "thread.archive" });
    } catch (error) {
      console.warn("an imported session was not held back", threadId, messageOf(error));
    }
  }
}

/**
 * Deletes the imports `threadIds` from the engine (their transcripts are Claude's, untouched; a later import brings them
 * again): for a thread gated onto a kit whose card was never made, which archived would open from the archive as any
 * chat, beside the terminal or the `claude` that holds its session.
 */
export async function forget(connection: EngineConnection, threadIds: readonly string[]): Promise<void> {
  for (const threadId of threadIds) {
    kept.delete(threadId);
    await command(connection, threadId, { type: "thread.delete" }).catch((error: unknown) => console.warn("a gated import was not deleted", threadId, messageOf(error)));
  }
}

/** Takes thread `threadId` out of the archive, once it is gated. */
export const unarchive = (connection: EngineConnection, threadId: string) => command(connection, threadId, { type: "thread.unarchive" });

/**
 * The runtime mode of a chat's thread around its terminal view (`./continueAsTerminal.ts`, `./continueAsChat.ts`): set to
 * ask while its CLI holds the session, the last hold should anything reach the thread; given back as the chat had it on
 * the way back, or on a failure. Never full access: a mode the app does not give reads as asking.
 */
export const setThreadRuntime = (connection: EngineConnection, threadId: string, runtimeMode: unknown) =>
  command(connection, threadId, { type: "thread.runtime-mode.set", runtimeMode: runtimeMode === "auto-accept-edits" || runtimeMode === "auto" ? runtimeMode : "approval-required" });

/** A kit an instance was just registered for may not be the engine's yet ("No orchestration provider adapter is registered"). */
const notYetRegistered = (error: unknown) => /provider adapter is registered/i.test(messageOf(error));

/** How a gated thread is to run. */
export interface Gate {
  /** The node whose choices make its kit, or one of its project's when it has no node yet. */
  kitNode: string;
  /** What makes its kit besides its choices (`kitShapeOf`): an agent's when none is given. */
  shape?: KitShape;
  cwd: string;
  mode: ChatMode;
  model: string;
  effort?: string;
  /** Fast and Ultracode, as the chat had them. */
  switches?: Switches;
  choices?: KitChoices;
  /** Its one name: its agent's (`@/chat/chatNames`). */
  title?: string;
}

/**
 * Makes thread `threadId` safe to show and to message: its mode set, never full access, then moved onto its kit, which
 * brings dummyPlane's guard; named as its agent. Resolves with the kit's instance. Nothing of a node changes here: a
 * failure leaves the thread where the engine has it, in the mode just set.
 */
export async function gateThread(connection: EngineConnection, threadId: string, gate: Gate): Promise<string> {
  const { runtimeMode, interactionMode } = modeSettings(gate.mode);
  await command(connection, threadId, { type: "thread.runtime-mode.set", runtimeMode });
  await command(connection, threadId, { type: "thread.interaction-mode.set", interactionMode });
  const instance = await chatKit(connection, gate.kitNode, gate.cwd, gate.shape ?? {}, gate.choices ?? {});
  const selection = modelSelection(gate.model, instance, gate.effort, gate.switches);
  for (let tries = 1; ; tries++) {
    try {
      await command(connection, threadId, { type: "provider.switch", modelSelection: selection });
      break;
    } catch (error) {
      if (!notYetRegistered(error) || tries >= 10) throw error;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  const title = gate.title?.trim();
  if (title) await command(connection, threadId, { type: "thread.metadata.update", title }).catch((error: unknown) => console.warn("the carried chat keeps its title", messageOf(error)));
  return instance;
}

/** For tests: forgets which sessions were carried over. */
export function forgetCarried() {
  wanted.clear();
  kept.clear();
}
