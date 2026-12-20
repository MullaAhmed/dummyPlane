import { messages } from "@/i18n";
import { engineBindChat, engineUnbindChat } from "@/ipc/engine";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore, terminalOf } from "@/store/nodes";
import { chatAgentState, forgetChat, reflectChat } from "./agentState";
import { chatOf, chatStore, type ChatLink } from "./chatStore";
import { messageOf, type EngineCallError } from "./connection";
import { ensureProject, modelSelection } from "./engine";
import { followStream } from "./follow";
import { engineLink } from "./link";
import { engineMessages } from "./messages";
import { activeRun, applyItem, emptyChat, withError, withLaunched, withSendFailed, withSent, withStopAsked, withStopFailed } from "./reducer";
import type { EngineLink } from "./supervisor";

/**
 * Each chat's link to the engine, kept outside React like a terminal's xterm (`@/nodes/terminal/registry`): Excalidraw
 * unmounts a node on a workspace switch, and the chat's stream must not end with it. A chat lets its thread go only
 * when its node is closed (`closeChat`, from `disposeTerminal`). The connection is the app's (`engineLink`), and a chat
 * outlives it: when it is lost, the chat waits for the next one and follows its thread there.
 */
interface Session {
  nodeId: string;
  threadId: string;
  /** The model it was opened with, for a node that is gone by the time it matters. */
  model: string;
  cwd: string;
  /** Known once the chat is set up: its project found, its thread bound to the node, its stream followed. */
  projectId?: string;
  /** It could talk at least once: a loss from then on reads as reconnecting. */
  met: boolean;
  /** When its thread was last read again for a lost piece of text. */
  readAt: number;
  unhear: () => void;
  unfollow?: () => void;
  /** The launch of the thread under way: a message sent meanwhile waits for it, then is dispatched. */
  launching?: Promise<void>;
  /** Closed, or replaced by a retry: what is still under way for it changes nothing. */
  over: boolean;
}

const sessions = new Map<string, Session>();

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
      const told = chatAgentState(link, chat ?? emptyChat);
      // While it connects it has nothing to say yet: what the engine's list said of it stays (`./roster.ts`).
      if (told.status !== null) reflectChat(nodeId, told);
    }
  });
}

/** Opens the chat of `nodeId` once: the engine, its project for the folder, the thread bound to the node, its stream. */
export function openChat(nodeId: string, payload: TerminalPayload) {
  if (sessions.has(nodeId) || !payload.engine) return;
  watchAgents();
  const session: Session = { nodeId, threadId: payload.engine.threadId, model: payload.engine.model, cwd: payload.cwd, over: false, met: false, readAt: 0, unhear: () => undefined };
  sessions.set(nodeId, session);
  chatStore.getState().setLink(nodeId, { state: "connecting" });
  session.unhear = engineLink.onChange((link) => hear(session, link));
  const before = engineLink.link;
  engineLink.want();
  // Already under way, or held: nothing was told by `want`.
  if (engineLink.link === before) hear(session, before);
}

/** Opens it again after a failure, from the start, and without waiting: the engine may have come since. */
export function retryChat(nodeId: string, payload: TerminalPayload) {
  const session = sessions.get(nodeId);
  if (session) end(session);
  engineLink.retryNow();
  openChat(nodeId, payload);
}

/**
 * The node was closed: its run under way is stopped (no agent goes on working for a node that is gone), its stream
 * ends, and the engine's calls for its thread no longer act as it. An undo opens the chat again, on the same thread.
 */
export function closeChat(nodeId: string) {
  const session = sessions.get(nodeId);
  const run = activeRun(chatOf(nodeId));
  if (session && run) {
    void engineLink.connection
      ?.call("orchestration.dispatchCommand", { type: "run.interrupt", commandId: crypto.randomUUID(), threadId: session.threadId, runId: run.id })
      .catch((error: unknown) => console.warn("closed chat's run not stopped", error));
  }
  if (session) end(session);
  forgetChat(nodeId);
  chatStore.getState().drop(nodeId);
  void engineUnbindChat(nodeId).catch((error: unknown) => console.warn("chat not unbound", error));
}

function end(session: Session) {
  session.over = true;
  session.unhear();
  session.unfollow?.();
  if (sessions.get(session.nodeId) === session) sessions.delete(session.nodeId);
}

/** What the app's link to the engine means for this chat. */
function hear(session: Session, link: EngineLink) {
  if (session.over) return;
  const { setLink, links } = chatStore.getState();
  if (link.phase === "connected") {
    // Set up once: its stream takes the next connections up by itself, and says when the chat can talk again.
    if (session.projectId === undefined) void setUp(session);
  } else if (link.phase === "blocked") {
    setLink(session.nodeId, failedLink(link.error));
  } else if (link.phase === "waiting" && link.error !== null) {
    setLink(session.nodeId, failedLink(link.error));
  } else if (links[session.nodeId]?.state !== "error" && links[session.nodeId]?.state !== "missing") {
    // A failure stays in view through the next tries, until one succeeds.
    setLink(session.nodeId, { state: session.met ? "reconnecting" : "connecting" });
  }
}

/** A failure to reach the engine: what `engine_start` said without its code, in the app's words where it has some. */
function failedLink(error: unknown): ChatLink {
  const path = missingEnginePath(error);
  if (path !== null) return { state: "missing", path };
  const [, code, detail] = /^engine-(\w+):\s*([\s\S]*)$/.exec(messageOf(error)) ?? [];
  const t = messages(engineMessages);
  if (code === "owned") return { state: "error", message: t.owned };
  if (code === "version") return { state: "error", message: `${t.version} (${detail})` };
  return { state: "error", message: detail ?? messageOf(error) };
}

async function setUp(session: Session) {
  const connection = engineLink.connection;
  if (!connection) return;
  /** Closed meanwhile, or lost: the next connection sets it up. */
  const gone = () => session.over || engineLink.connection !== connection;
  try {
    const projectId = await ensureProject(connection, session.cwd);
    if (gone()) return;
    // Bound before the thread is launched: its first tool call already acts as this node.
    await engineBindChat(session.nodeId, session.threadId);
    if (gone()) return;
    session.projectId = projectId;
    follow(session);
  } catch (error) {
    if (!gone()) chatStore.getState().setLink(session.nodeId, { state: "error", message: messageOf(error) });
  }
}

/**
 * Follows the thread, on this connection and the next ones. The chat can talk once the engine said what it holds of the
 * thread: a message sent before would launch a thread it has. A thread it does not have yet (a new chat) is refused at
 * once (`isMissingThread`): the chat stays empty, and its first message launches the thread, then follows it again.
 */
function follow(session: Session) {
  session.unfollow?.();
  const { update, setLink } = chatStore.getState();
  const { nodeId } = session;
  const isReady = () => chatStore.getState().links[nodeId]?.state === "ready";
  const ready = () => {
    session.met = true;
    if (!isReady()) setLink(nodeId, { state: "ready" });
  };
  /** Before the chat can talk the failure is its link's; after, it is said in the chat. */
  const say = (error: unknown) => {
    if (isReady()) update(nodeId, (chat) => withError(chat, messageOf(error)));
    else setLink(nodeId, { state: "error", message: messageOf(error) });
  };
  session.unfollow = followStream(engineLink, {
    tag: "orchestration.subscribeThread",
    payload: () => ({ threadId: session.threadId, acceptTextDeltas: true }),
    onValue: (item) => {
      const whole = !chatOf(nodeId).missed;
      update(nodeId, (chat) => applyItem(chat, item));
      ready();
      // A piece of live text was lost: the thread is read again, whole.
      if (whole && chatOf(nodeId).missed) readAgain(session);
    },
    onRefused: (error) => {
      if (!chatOf(nodeId).launched && isMissingThread(error)) ready();
      else say(error);
    },
    onBroken: say,
  });
}

/** The shortest time between two full reads of one thread: an engine that keeps losing pieces is not asked in a loop. */
const READ_EVERY = 2_000;

function readAgain(session: Session) {
  const wait = Math.max(0, session.readAt + READ_EVERY - Date.now());
  setTimeout(() => {
    if (session.over || !chatOf(session.nodeId).missed) return;
    session.readAt = Date.now();
    follow(session);
  }, wait);
}

/** The chat can talk: linked, and the engine said what it holds of the thread (before, a send would launch one it has). */
export const ready = (nodeId: string) => {
  const session = sessions.get(nodeId);
  const { connection } = engineLink;
  if (chatStore.getState().links[nodeId]?.state !== "ready") return null;
  return session?.projectId && connection ? { session, connection, projectId: session.projectId } : null;
};

/** A thread's title in the engine: the first line of its first message, cut short. */
const titleOf = (text: string) => text.trim().split(/\r?\n/)[0].slice(0, 80);

/** The model the node names now: it may have changed since the chat was opened. */
const modelOf = (session: Session) => terminalOf(nodesStore.getState().nodes[session.nodeId])?.engine?.model ?? session.model;

/**
 * Sends one command about the chat's thread. False when the engine is out of reach, or refused it: its reason is then
 * said in the chat.
 */
export async function command(nodeId: string, what: { type: string } & Record<string, unknown>): Promise<boolean> {
  const live = ready(nodeId);
  if (!live) return false;
  try {
    await live.connection.call("orchestration.dispatchCommand", { ...what, commandId: crypto.randomUUID(), threadId: live.session.threadId });
    return true;
  } catch (error) {
    chatStore.getState().update(nodeId, (chat) => withError(chat, messageOf(error)));
    return false;
  }
}

/**
 * Sends `text`: drawn at once, then launched as the thread's first message, queued after the run under way, or with
 * `steer` handed to that run now. False when it did not reach the engine: the message is taken back and the error said
 * in the chat.
 */
export async function sendChat(nodeId: string, text: string, how: { steer?: boolean } = {}): Promise<boolean> {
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
          modelSelection: modelSelection(modelOf(session)),
          runtimeMode: "approval-required",
          interactionMode: "default",
          workspaceStrategy: { type: "root" },
          initialMessage: { messageId, text, attachments: [] },
        })
        .then(() => {
          if (session.over) return;
          update(nodeId, withLaunched);
          // The thread exists now: its stream, refused before, has something to follow.
          follow(session);
        });
      session.launching = launching;
      try {
        await launching;
      } finally {
        if (session.launching === launching) session.launching = undefined;
      }
    } else {
      const working = how.steer ? activeRun(chatOf(nodeId)) : undefined;
      await connection.call("orchestration.dispatchCommand", {
        type: "message.dispatch",
        createdBy: "user",
        creationSource: "web",
        commandId: crypto.randomUUID(),
        threadId: session.threadId,
        messageId,
        text,
        attachments: [],
        dispatchMode: working ? { type: "steer_active", targetRunId: working.id } : { type: "queue_after_active" },
      });
    }
    return true;
  } catch (error) {
    update(nodeId, (chat) => withError(withSendFailed(chat, messageId), messageOf(error)));
    return false;
  }
}

/** How long a line waits for its chat to be able to talk: past it, its sender keeps it. */
const LINE_WAIT = 60_000;

/** The chat can talk, opened first if nobody did: false when it cannot be reached, or took too long. */
function reachable(nodeId: string): Promise<boolean> {
  const payload = terminalOf(nodesStore.getState().nodes[nodeId]);
  if (!sessions.has(nodeId) && payload) openChat(nodeId, payload);
  const standing = () => {
    const state = chatStore.getState().links[nodeId]?.state;
    return state === "connecting" || state === "reconnecting" ? null : state === "ready";
  };
  const now = standing();
  if (now !== null) return Promise.resolve(now);
  return new Promise((resolve) => {
    const settle = (reached: boolean) => {
      clearTimeout(timer);
      unhear();
      resolve(reached);
    };
    const timer = setTimeout(() => settle(false), LINE_WAIT);
    const unhear = chatStore.subscribe(() => {
      const reached = standing();
      if (reached !== null) settle(reached);
    });
  });
}

/**
 * A line dummyPlane hands the chat (a linked agent's message, a sub-agent's news, the command bar's text): sent as a
 * message of the person's, the chat opened for it when nobody did. Rejects when it did not reach the engine, for the
 * caller to keep it or say so.
 */
export async function sendChatLine(nodeId: string, text: string): Promise<void> {
  if (!(await reachable(nodeId)) || !(await sendChat(nodeId, text))) throw new Error(messages(engineMessages).notSent);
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
  return command(nodeId, { type: "runtime-request.respond", requestId, decision });
}
