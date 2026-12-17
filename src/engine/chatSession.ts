import { messages } from "@/i18n";
import { engineBindChat, engineUnbindChat } from "@/ipc/engine";
import type { TerminalPayload } from "@/nodes/types";
import { chatAgentState, forgetChat, reflectChat } from "./agentState";
import { chatOf, chatStore } from "./chatStore";
import type { EngineCallError, EngineConnection, EngineStream } from "./connection";
import { ensureEngine, ensureProject } from "./engine";
import { engineMessages } from "./messages";
import { activeRun, applyItem, emptyChat, withError, withLaunched, withSendFailed, withSent, withStopAsked, withStopFailed } from "./reducer";

/**
 * Each chat's link to the engine, kept outside React like a terminal's xterm (`@/nodes/terminal/registry`): Excalidraw
 * unmounts a node on a workspace switch, and the chat's stream must not end with it. A chat lets its thread go only
 * when its node is closed (`closeChat`, from `disposeTerminal`).
 */
interface Session {
  nodeId: string;
  threadId: string;
  model: string;
  cwd: string;
  connection?: EngineConnection;
  projectId?: string;
  stream?: EngineStream;
  /** The launch of the thread under way: a message sent meanwhile waits for it, then is dispatched. */
  launching?: Promise<void>;
  /** Closed, or replaced by a retry: what is still under way for it changes nothing. */
  over: boolean;
}

const sessions = new Map<string, Session>();

/** Its words for a failure: the engine's own message, or what `engine_start` said. */
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * The engine has no such thread: what a subscribe to a chat not launched yet ends with, at once (measured on 0.1.16: an
 * `Exit` failure whose cause is `ProjectionStoreThreadNotFoundError`, "No orchestration projection exists for thread").
 */
export function isMissingThread(error: unknown): boolean {
  // By name, not instanceof: a module loaded twice (a test's reset, a hot reload) makes a second class.
  if (!(error instanceof Error) || error.name !== "EngineCallError") return false;
  let cause = "";
  try {
    cause = JSON.stringify((error as EngineCallError).cause) ?? "";
  } catch {
    cause = "";
  }
  return /ThreadNotFound|No orchestration projection exists/.test(`${error.message} ${cause}`);
}

/** The path `engine_start` looked at, when it says the engine is missing (`engine-missing: <path>`). */
export function missingEnginePath(error: unknown): string | null {
  const match = /engine-missing:\s*([\s\S]*)$/.exec(messageOf(error));
  return match ? match[1].trim() : null;
}

/** Set once the first chat opens: each chat's link and runs are told to the stores every agent is read from. */
let watching = false;

function watchAgents() {
  if (watching) return;
  watching = true;
  chatStore.subscribe((state, previous) => {
    for (const nodeId of sessions.keys()) {
      const link = state.links[nodeId];
      const chat = state.chats[nodeId];
      if (link === previous.links[nodeId] && chat === previous.chats[nodeId]) continue;
      reflectChat(nodeId, chatAgentState(link, chat ?? emptyChat));
    }
  });
}

/** Opens the chat of `nodeId` once: the engine, its project for the folder, the thread bound to the node, its stream. */
export function openChat(nodeId: string, payload: TerminalPayload) {
  if (sessions.has(nodeId) || !payload.engine) return;
  watchAgents();
  const session: Session = { nodeId, threadId: payload.engine.threadId, model: payload.engine.model, cwd: payload.cwd, over: false };
  sessions.set(nodeId, session);
  void connect(session);
}

/** Opens it again after a failure, from the start: the engine may have come since, or been started again. */
export function retryChat(nodeId: string, payload: TerminalPayload) {
  const session = sessions.get(nodeId);
  if (session) end(session);
  openChat(nodeId, payload);
}

/**
 * The node was closed: its run under way is stopped (no agent goes on working for a node that is gone), its stream
 * ends, and the engine's calls for its thread no longer act as it. An undo opens the chat again, on the same thread.
 */
export function closeChat(nodeId: string) {
  const session = sessions.get(nodeId);
  const run = activeRun(chatOf(nodeId));
  if (session?.connection && run) {
    void session.connection
      .call("orchestration.dispatchCommand", { type: "run.interrupt", commandId: crypto.randomUUID(), threadId: session.threadId, runId: run.id })
      .catch((error: unknown) => console.warn("closed chat's run not stopped", error));
  }
  if (session) end(session);
  forgetChat(nodeId);
  chatStore.getState().drop(nodeId);
  void engineUnbindChat(nodeId).catch((error: unknown) => console.warn("chat not unbound", error));
}

function end(session: Session) {
  session.over = true;
  session.stream?.cancel();
  if (sessions.get(session.nodeId) === session) sessions.delete(session.nodeId);
}

async function connect(session: Session) {
  const { setLink } = chatStore.getState();
  setLink(session.nodeId, { state: "connecting" });
  try {
    const connection = await ensureEngine();
    if (session.over) return;
    session.connection = connection;
    // The engine stopped (or the app's socket did): the chat says so, and Retry starts it again with a new address and key.
    connection.onClose(() => {
      if (session.over || session.connection !== connection) return;
      session.connection = undefined;
      setLink(session.nodeId, { state: "error", message: messages(engineMessages).lost });
    });
    session.projectId = await ensureProject(connection, session.cwd);
    if (session.over) return;
    // Bound before the thread is launched: its first tool call already acts as this node.
    await engineBindChat(session.nodeId, session.threadId);
    if (session.over) return;
    // Ready once the engine said what it holds of the thread: a message sent before would launch a thread it has.
    const failed = await subscribe(session, connection);
    if (failed) throw failed;
    // Lost meanwhile: its close already said so, and Ready must not cover it.
    if (session.over || session.connection !== connection || connection.closed) return;
    setLink(session.nodeId, { state: "ready" });
  } catch (error) {
    if (session.over) return;
    const path = missingEnginePath(error);
    setLink(session.nodeId, path !== null ? { state: "missing", path } : { state: "error", message: messageOf(error) });
  }
}

/**
 * Follows the thread; resolves at its first item, or once it failed before one. A thread the engine does not have yet
 * (a new chat) fails at once (`isMissingThread`): the chat stays empty, and its first message launches the thread, then
 * follows it again. Any other failure before the first item resolves with it, for the caller to say; after, it is said
 * in the chat.
 */
function subscribe(session: Session, connection: EngineConnection): Promise<unknown> {
  session.stream?.cancel();
  let heard = false;
  let first: (failure: unknown) => void = () => undefined;
  const firstHeard = new Promise<unknown>((resolve) => (first = resolve));
  const stream = connection.stream("orchestration.subscribeThread", { threadId: session.threadId, acceptTextDeltas: true }, (item) => {
    if (session.over || session.stream !== stream) return;
    heard = true;
    chatStore.getState().update(session.nodeId, (chat) => applyItem(chat, item));
    first(null);
  });
  session.stream = stream;
  stream.done.then(
    () => first(null),
    (error: unknown) => {
      if (session.over || session.stream !== stream || connection.closed) return first(null);
      session.stream = undefined;
      const launched = chatOf(session.nodeId).launched;
      if (!heard && !launched && isMissingThread(error)) return first(null);
      if (!heard && !launched) return first(error);
      // A thread launched from here that cannot be followed, or a stream that broke: the chat says so.
      chatStore.getState().update(session.nodeId, (chat) => withError(chat, messageOf(error)));
      first(null);
    },
  );
  return firstHeard;
}

/** The chat can talk: linked, and the engine said what it holds of the thread (before, a send would launch one it has). */
const ready = (nodeId: string) => {
  const session = sessions.get(nodeId);
  if (chatStore.getState().links[nodeId]?.state !== "ready") return null;
  return session?.connection && session.projectId ? { session, connection: session.connection, projectId: session.projectId } : null;
};

/** A thread's title in the engine: the first line of its first message, cut short. */
const titleOf = (text: string) => text.trim().split(/\r?\n/)[0].slice(0, 80);

/**
 * Sends `text`: drawn at once, then launched as the thread's first message, or queued after the run under way. False
 * when it did not reach the engine: the message is taken back and the error said in the chat.
 */
export async function sendChat(nodeId: string, text: string): Promise<boolean> {
  const live = ready(nodeId);
  if (!live || !text.trim()) return false;
  const { session, connection, projectId } = live;
  const { update } = chatStore.getState();
  const messageId = crypto.randomUUID();
  update(nodeId, (chat) => withSent(chat, messageId, text));
  try {
    // A message sent while the thread's launch is under way waits for it: a second launch of one thread fails.
    while (session.launching) await session.launching.catch(() => undefined);
    if (!chatOf(nodeId).launched) {
      const launching = connection
        .call("orchestration.launchThread", {
          commandId: crypto.randomUUID(),
          threadId: session.threadId,
          projectId,
          title: titleOf(text),
          modelSelection: { instanceId: "claudeAgent", model: session.model },
          runtimeMode: "approval-required",
          interactionMode: "default",
          workspaceStrategy: { type: "root" },
          initialMessage: { messageId, text, attachments: [] },
        })
        .then(() => {
          if (session.over) return;
          update(nodeId, withLaunched);
          // The thread exists now: its stream, which failed before, has something to follow.
          void subscribe(session, connection);
        });
      session.launching = launching;
      try {
        await launching;
      } finally {
        if (session.launching === launching) session.launching = undefined;
      }
    } else {
      await connection.call("orchestration.dispatchCommand", {
        type: "message.dispatch",
        createdBy: "user",
        creationSource: "web",
        commandId: crypto.randomUUID(),
        threadId: session.threadId,
        messageId,
        text,
        attachments: [],
        dispatchMode: { type: "queue_after_active" },
      });
    }
    return true;
  } catch (error) {
    update(nodeId, (chat) => withError(withSendFailed(chat, messageId), messageOf(error)));
    return false;
  }
}

/**
 * A line dummyPlane hands the chat (a linked agent's message, a sub-agent's news, the command bar's text): sent as a
 * message of the person's. Rejects when it did not reach the engine, for the caller to keep it or say so.
 */
export async function sendChatLine(nodeId: string, text: string): Promise<void> {
  if (!(await sendChat(nodeId, text))) throw new Error(messages(engineMessages).notSent);
}

/** Stops the run under way. The engine can take seconds to settle it: the chat reads Stopping until it does. */
export async function stopChat(nodeId: string) {
  const live = ready(nodeId);
  const run = activeRun(chatOf(nodeId));
  if (!live || !run) return;
  const { update } = chatStore.getState();
  update(nodeId, (chat) => withStopAsked(chat, run.id));
  try {
    await live.connection.call("orchestration.dispatchCommand", { type: "run.interrupt", commandId: crypto.randomUUID(), threadId: live.session.threadId, runId: run.id });
  } catch (error) {
    update(nodeId, (chat) => withError(withStopFailed(chat, run.id), messageOf(error)));
  }
}

/** Allow (`accept`) or Deny (`decline`) what the agent asked; false when the answer did not reach the engine. */
export async function answerChat(nodeId: string, requestId: string, decision: "accept" | "decline"): Promise<boolean> {
  const live = ready(nodeId);
  if (!live) return false;
  try {
    await live.connection.call("orchestration.dispatchCommand", { type: "runtime-request.respond", commandId: crypto.randomUUID(), threadId: live.session.threadId, requestId, decision });
    return true;
  } catch (error) {
    chatStore.getState().update(nodeId, (chat) => withError(chat, messageOf(error)));
    return false;
  }
}
