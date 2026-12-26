import { heardFrom } from "@/agents/manager";
import { isCarrying } from "@/nodes/terminal/carrying";
import { messages } from "@/i18n";
import { engineBindChat, engineUnbindChat } from "@/ipc/engine";
import type { TerminalPayload } from "@/nodes/types";
import { nodeNameOf, nodesStore, sessionOf, updateSession } from "@/store/nodes";
import type { FromBrowser } from "@/agents/startQuestion";
import { forgetQuestion, reflectQuestion } from "@/agents/textQuestions";
import { chatAgentState, forgetChat, reflectChat } from "./agentState";
import { chatOf, chatStore, drawUnsent, sendingOf, type ChatLink } from "./chatStore";
import { judgeLater } from "./keptFields";
import { noteSession } from "./threadSession";
import { beginTurn, detachSessions, endingOf, openSessions } from "./endAgent";
import { type EngineConnection, messageOf, type EngineCallError } from "./connection";
import { dropFiles, filesToHold, filesToSend, filesUp, forgetFiles, giveBackFiles, isStarting } from "./chatFiles";
import { waitingOn } from "./chatView";
import { modeSettings } from "./chatMode";
import { chatKit, ensureKit, ensureProject, forgetKit, modelSelection, standIn, turnKit } from "./engine";
import { launchAccount } from "./launchChat";
import { chatChoices, kitShapeOf, refusalIn, setRefusal } from "./together/choices";
import { workplaceOf, type Workplace } from "./workplace";
import { followStream } from "./follow";
import { engineGetting } from "./getting";
import { engineLink } from "./link";
import { stopReason, type StopBy } from "./stops";
import { engineMessages } from "./messages";
import { logStage, now } from "./timing";
import { noteTold, watchUnheard, withOwedNote } from "./unheardCalls";
import { markHanded, markSentFiles } from "./together/handed";
import { activeRun, applyItem, chatPhase, pendingApprovals, emptyChat, holdsMessage, withError, withLaunched, withSendFailed, withSent, withStopAsked, withStopFailed, withUnsent, withWaiting, withoutErrors, isSettled } from "./reducer";
import { callCut, confirmed, discard, hold, notArrived, release, send, sendAgain as again, withFiles, snapshotCame, type MessageIds, type SentFile, type SentMessage } from "./sentMessages";
import type { EngineLink } from "./supervisor";
import { personSaid } from "./personSaid";
import { personSendsOn, Undecided } from "./undecided";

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
  /** The worktree it stands in, when it does: its thread is launched there. */
  worktree?: Workplace["worktree"];
  /** It could talk at least once: a loss from then on reads as reconnecting. */
  met: boolean;
  /** The messages whose call was cut with the connection, until the engine says whether it has them. */
  cut: Map<string, (arrived: boolean) => void>;
  /** Its older turns were asked for (`wholeChat`): it is read whole from then on. */
  whole?: true;
  /** When its thread was last read again for a lost piece of text. */
  readAt: number;
  unhear: () => void;
  unfollow?: () => void;
  /** The launch of the thread under way: a message sent meanwhile waits for it, then is dispatched. */
  launching?: Promise<void>;
  /** Closed, or replaced by a retry: what is still under way for it changes nothing. */
  over: boolean;
  /** Its folder's project and worktree, asked of git as it opens: beside the engine's start, not after it. */
  workplace?: Promise<Workplace>;
  /** When it was opened, and when its first message was sent: what the log says of a slow start (`./timing.ts`). */
  openedAt?: number;
  sentAt?: number;
}

const sessions = new Map<string, Session>();

/**
 * The engine has no such thread: what a subscribe to a chat not launched yet ends with, at once (measured on 0.1.16: an
 * `Exit` failure whose cause is `ProjectionStoreThreadNotFoundError`, "No orchestration projection exists for thread").
 */
export const isMissingThread = (error: unknown) => refusedFor(error, /ThreadNotFound|No orchestration projection exists/);

/** A launch of a thread the engine has already: one whose answer never came, say. The chat goes on as launched. */
const isThereAlready = (error: unknown) => refusedFor(error, /ThreadAlreadyExists/);

function refusedFor(error: unknown, reason: RegExp): boolean {
  // By name, not instanceof: a module loaded twice (a test's reset, a hot reload) makes a second class.
  if (!(error instanceof Error) || error.name !== "EngineCallError") return false;
  let cause = "";
  try {
    cause = JSON.stringify((error as EngineCallError).cause) ?? "";
  } catch {
    cause = "";
  }
  return reason.test(`${error.message} ${cause}`);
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
  // A chat whose steps run without the guard being asked is stopped, and the agent that opened it hears it at once:
  // what it hands that chat is held until the user lets it go on (`./together/mailbox.ts`). Imported late: the mission's
  // lines import this module.
  watchUnheard((nodeId) => {
    void stopChat(nodeId, "guard");
    const record = nodesStore.getState().nodes[nodeId];
    const parent = record?.kind === "terminal" ? record.payload.spawnedBy : undefined;
    if (!parent) return;
    const name = nodeNameOf(record) || nodeId;
    void import("@/mission/events").then(({ notify }) => notify(parent, messages(engineMessages).unaskedParent(name)));
  });
  engineLink.onChange((link) => {
    if (link.phase === "connected") for (const threadId of toStop.keys()) void tellToStop(threadId);
  });
  engineGetting.subscribe(() => {
    for (const session of sessions.values()) hear(session, engineLink.link);
  });
  // A chat read before its node was there: whom its question is for is known now.
  nodesStore.subscribe((state, previous) => {
    if (state.nodes === previous.nodes) return;
    for (const nodeId of sessions.keys()) if (state.nodes[nodeId] && !previous.nodes[nodeId]) reflectQuestion(nodeId, chatOf(nodeId));
  });
  chatStore.subscribe((state, previous) => {
    for (const nodeId of sessions.keys()) {
      const link = state.links[nodeId];
      const chat = state.chats[nodeId];
      if (link === previous.links[nodeId] && chat === previous.chats[nodeId]) continue;
      const told = chatAgentState(link, chat ?? emptyChat);
      // While it connects it has nothing to say yet: what the engine's list said of it stays (`./roster.ts`).
      if (told.status !== null) reflectChat(nodeId, told);
      if (chat !== previous.chats[nodeId]) reflectQuestion(nodeId, chat ?? emptyChat);
    }
  });
}

/**
 * The threads whose node was closed and whose agent the engine was not told to stop yet, each with its one command's id:
 * told at once when the engine can hear it, else on the next connection.
 */
const toStop = new Map<string, string>();

/**
 * Stops all a thread has at work. `thread.stop` ends the run, whatever its stage, and holds what waited its turn; a
 * command the agent left in the background goes on through it, and ends with the agent's session (both seen on 0.1.16).
 */
async function tellToStop(threadId: string) {
  const { connection } = engineLink;
  const commandId = toStop.get(threadId);
  if (!connection || commandId === undefined) return;
  try {
    await connection.call("orchestration.dispatchCommand", { type: "thread.stop", commandId, threadId });
    const open = openSessions(await connection.call("orchestration.getThreadProjection", { threadId, fields: ["providerSessions"] }));
    // An undo can have brought the chat back meanwhile: its next turn's session is not ended.
    if (toStop.get(threadId) !== commandId) return;
    await detachSessions(connection, threadId, open);
  } catch (error) {
    if (connection.closed) return;
    // Never launched: there is nothing to stop.
    if (!isMissingThread(error)) console.warn("closed chat's agent not stopped", error);
  }
  if (toStop.get(threadId) === commandId) toStop.delete(threadId);
}

/** The instance a turn of the chat runs on: the engine's word for its thread, else the one it was launched on. */
export function instanceOf(nodeId: string): string | undefined {
  const held = (chatOf(nodeId).records.thread?.modelSelection as { instanceId?: unknown } | undefined)?.instanceId;
  return typeof held === "string" ? held : sessionOf(nodesStore.getState().nodes[nodeId])?.engine?.instance;
}

/** No run is under way: its Claude may be given another kit (the engine ends a run whose Claude it changes). */
const atRest = (nodeId: string) => !Object.values(chatOf(nodeId).runs).some((run) => !run.held && !isSettled(run.status));

/** Chat `nodeId` rests: no run under way or queued, nothing it asks waits. What dummyPlane reminds it of waits for this. */
export const chatAtRest = (nodeId: string) => atRest(nodeId) && chatPhase(chatOf(nodeId)) !== "queued" && pendingApprovals(chatOf(nodeId)).length === 0;

/**
 * The engine has a kit's settings and not yet its instance: it answers a settings change once it is saved, and takes the
 * instances up after (measured on 0.1.16: each switch sent right after its kit's settings was refused, and taken 50 to
 * 95 ms later). A first message never met this: its launch does more before it looks for the instance.
 */
const isNotUpYet = (error: unknown) => refusedFor(error, /No orchestration provider adapter is registered/);

/** How long the engine has to take a kit up, and how often it is asked. */
const KIT_LIMIT = 10_000;
const KIT_LOOK = 50;

/** Moves the thread to the kit of `selection` once the engine has it. False when a turn began while it was waited for. */
async function switchOnceUp(connection: EngineConnection, nodeId: string, threadId: string, selection: ReturnType<typeof modelSelection>): Promise<boolean> {
  const limit = Date.now() + KIT_LIMIT;
  for (;;) {
    try {
      // A command it refused once stays refused under its id: each try has its own.
      await connection.call("orchestration.dispatchCommand", { type: "provider.switch", commandId: crypto.randomUUID(), threadId, modelSelection: selection });
      return true;
    } catch (error) {
      if (!isNotUpYet(error) || Date.now() >= limit) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, KIT_LOOK));
    if (!atRest(nodeId)) return false;
  }
}

/** Has launched chat `nodeId`, at rest, run on kit `instance` from now on. False when a turn begun meanwhile kept it where it is. */
export async function moveTo(connection: EngineConnection, nodeId: string, instance: string): Promise<boolean> {
  const engine = sessionOf(nodesStore.getState().nodes[nodeId])?.engine;
  const held = instanceOf(nodeId);
  // Its kit was asked for at rest, which takes seconds: a turn begun meanwhile (another line, the person's message) is
  // never cut by the move. It goes on on its kit; the next turn at rest moves it.
  const leftAlone = () => {
    console.warn(`chat ${nodeId} not moved to kit ${instance}: a turn began meanwhile`);
    return false;
  };
  if (engine && held && held !== instance && !atRest(nodeId)) return leftAlone();
  if (engine && held && held !== instance) {
    // The engine moves no chat off an instance it does not have (tried): the old one stands in for the move.
    const gone = await standIn(connection, held, instance);
    const selection = modelSelection(engine.model, instance, engine.effort);
    try {
      if (!(await switchOnceUp(connection, nodeId, engine.threadId, selection))) return leftAlone();
    } finally {
      await gone();
    }
  }
  const now = sessionOf(nodesStore.getState().nodes[nodeId])?.engine;
  if (now && now.instance !== instance) updateSession(nodeId, { engine: { ...now, instance } });
  return true;
}

/** A turn's kit slower than this is said in the log. */
const SLOW_KIT = 500;

/** The kits being made ready for a turn, by node: two messages at once ask once. */
const settling = new Map<string, { asks: boolean; ready: Promise<void> }>();

/**
 * Makes ready the kit of the chat's next turn. At rest, a turn starts its agent: the project's setup may hold something the
 * user has not approved since the last one, so the kit is the one for what the folder holds now, and the chat is moved when
 * that is another. At work, it goes on with what it started with. `asks`: for the person's own message, rejects with
 * `Undecided` when they must decide first. Not shared with a turn of nobody's: an agent's line neither asks nor waits for it.
 *
 * An agent being ended after its report (`./endAgent.ts`) is waited for first; from the answer on, it is not ended.
 */
async function readyForTurn(connection: EngineConnection, nodeId: string, asks = false): Promise<void> {
  const ending = endingOf(nodeId);
  if (ending) await ending;
  // Said before anything else is awaited.
  const readied = beginTurn(nodeId);
  try {
    await kitForTurn(connection, nodeId, asks);
  } finally {
    readied();
  }
}

async function kitForTurn(connection: EngineConnection, nodeId: string, asks: boolean): Promise<void> {
  const payload = sessionOf(nodesStore.getState().nodes[nodeId]);
  const instance = instanceOf(nodeId);
  // Not known yet: the thread says which, and its kit is asked for then.
  if (!payload || !instance || !atRest(nodeId)) return ensureKit(connection, instance);
  const under = settling.get(nodeId);
  if (under?.asks === asks) return under.ready;
  if (under) {
    await under.ready.catch(() => undefined);
    // It may be at work by now, or on another kit.
    return kitForTurn(connection, nodeId, asks);
  }
  const began = now();
  const kit = instance.startsWith("dp-")
    ? turnKit(connection, nodeId, instance, payload.cwd, asks)
    : // Launched before chats had kits: it gets one.
      chatChoices(nodeId, payload).then((choices) => chatKit(connection, nodeId, payload.cwd, kitShapeOf(nodeId, payload), choices, asks));
  // Each turn at rest looks at the folder again: said when that is slow.
  const ready = kit
    .then((next) => {
      logStage(nodeId, "turn's kit", began, SLOW_KIT);
      return moveTo(connection, nodeId, next);
    })
    .then(() => undefined)
    .finally(() => settling.delete(nodeId));
  settling.set(nodeId, { asks, ready });
  return ready;
}

/** The engine does not have the instance a turn was to run on. */
const isForgotten = (error: unknown) => refusedFor(error, /Provider instance .* is disabled/);

/** Waits for the chat's kit, and keeps why it could not be had for the chat to say (`./together/choices.ts`). */
async function registerFor({ nodeId }: Session, kit: Promise<void>): Promise<string | null> {
  try {
    await kit;
    setRefusal(nodeId, null);
    return null;
  } catch (error) {
    if (error instanceof Undecided) throw error;
    const refusal = refusalIn(error);
    setRefusal(nodeId, refusal);
    return refusal?.text ?? messageOf(error);
  }
}

/** Forgets that chat `nodeId`'s kit was registered. */
export function dropKit(nodeId: string) {
  const { connection } = engineLink;
  if (connection) forgetKit(connection, instanceOf(nodeId));
}

/** Rejects unless the kit of chat `nodeId`'s next turn is ready: for a turn started outside its session (a line). */
export async function kitReady(nodeId: string): Promise<void> {
  const { connection } = engineLink;
  if (connection) await readyForTurn(connection, nodeId);
}

/**
 * The same for a command of the person's that starts a turn: false when its kit could not be had, with why said in the
 * chat, or when they gave up at the question before it.
 */
export async function turnReady(nodeId: string): Promise<boolean> {
  const live = ready(nodeId);
  if (!live) return false;
  const why = await decidedFirst(live, true, ({ session, connection }, asks) => registerFor(session, readyForTurn(connection, nodeId, asks)));
  if (why === HELD) return false;
  if (why) chatStore.getState().update(nodeId, (chat) => withError(chat, why));
  return !why;
}

/** The person gave up at the question before their turn: nothing was sent, and nothing went wrong. */
const HELD = Symbol("held");

/**
 * Runs `go`, and for a turn of the person's (`asks`) puts the question it was refused for, then runs it once more, asking
 * nothing: what the kit says by then is what their card says, as at a start. Asked here, where nothing but this message
 * waits on it: an agent's line, a launch and another message go on meanwhile.
 */
async function decidedFirst(live: Live, asks: boolean, go: (live: Live, asks: boolean) => Promise<string | null>, from?: FromBrowser): Promise<string | null | typeof HELD> {
  try {
    return await go(live, asks);
  } catch (error) {
    if (!(error instanceof Undecided)) throw error;
  }
  const { nodeId } = live.session;
  if (!(await personSendsOn(nodeId, from))) return HELD;
  // The question may have stood for long: the engine was lost meanwhile, or the chat closed.
  const now = ready(nodeId);
  return now ? go(now, false) : messages(engineMessages).notSent;
}

/** What was written in the chat of a card that no Undo can bring back: gone with its files. */
export function forgetWritten(nodeId: string): void {
  dropFiles(nodeId);
  chatStore.getState().drop(nodeId);
}

/** Opens the chat of `nodeId` once: the engine, its project for the folder, the thread bound to the node, its stream. */
export function openChat(nodeId: string, payload: TerminalPayload) {
  if (sessions.has(nodeId) || !payload.engine) return;
  watchAgents();
  const session: Session = { nodeId, threadId: payload.engine.threadId, model: payload.engine.model, cwd: payload.cwd, over: false, met: false, cut: new Map(), readAt: 0, unhear: () => undefined, openedAt: now() };
  sessions.set(nodeId, session);
  // It needs no engine: it is asked while the engine starts.
  session.workplace = workplaceOf(session.cwd);
  // Back on the canvas before the engine heard of its end: there is no end any more.
  toStop.delete(session.threadId);
  chatStore.getState().setLink(nodeId, { state: "connecting" });
  // Back by an Undo: what was not sent is drawn again.
  for (const message of sendingOf(nodeId).sent) if (message.state === "failed") drawUnsent(nodeId, message);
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
 * The node was closed: its agent is stopped (none goes on working for a node that is gone), even one whose first message
 * is still on its way, or that the engine is out of reach of; its stream ends, and the engine's calls for its thread no
 * longer act as it. An undo opens the chat again, on the same thread.
 */
export function closeChat(nodeId: string) {
  const session = sessions.get(nodeId);
  const threadId = session?.threadId ?? sessionOf(nodesStore.getState().nodes[nodeId])?.engine?.threadId;
  if (threadId) {
    watchAgents();
    toStop.set(threadId, crypto.randomUUID());
    // A launch under way has no thread to stop until it ends.
    void Promise.resolve(session?.launching)
      .catch(() => undefined)
      .then(() => tellToStop(threadId));
  }
  if (session) end(session);
  forgetChat(nodeId);
  forgetQuestion(nodeId);
  // What was on its way is judged by what the engine holds, should an Undo open the chat again.
  for (const message of sendingOf(nodeId).sent) {
    const { messageId, state } = message;
    // Handed to nobody yet, it goes nowhere now: an Undo brings it back as words not sent.
    if (state === "waiting") cameBack(nodeId, message);
    if (state !== "sending") continue;
    judgeLater(messageId);
    chatStore.getState().setSending(nodeId, callCut(sendingOf(nodeId), messageId));
  }
  // Its words and files stay: an Undo brings the card back with them (`forgetWritten` when none can).
  chatStore.getState().close(nodeId);
  void engineUnbindChat(nodeId).catch((error: unknown) => console.warn("chat not unbound", error));
}

/**
 * Chat `nodeId` goes on in its terminal view (`./continueAsTerminal.ts`), its agent stopped already: its stream ends and the
 * engine's calls for its thread no longer act as the node, whose MCP is its terminal's from now on. What was written in its
 * field and not sent stays, for its way back.
 */
export function leaveChat(nodeId: string) {
  const session = sessions.get(nodeId);
  if (session) end(session);
  forgetChat(nodeId);
  forgetQuestion(nodeId);
  chatStore.getState().setLink(nodeId, { state: "connecting" });
  void engineUnbindChat(nodeId).catch((error: unknown) => console.warn("chat not unbound", error));
}

function end(session: Session) {
  session.over = true;
  session.unhear();
  session.unfollow?.();
  for (const settle of session.cut.values()) settle(false);
  session.cut.clear();
  if (sessions.get(session.nodeId) === session) sessions.delete(session.nodeId);
}

const FAILED = new Set<ChatLink["state"] | undefined>(["error", "missing", "getFailed"]);

/** The engine has the thread: the card remembers it, and reads as a deleted chat's if the engine ever does not. */
function remember({ nodeId, threadId }: Session) {
  const engine = sessionOf(nodesStore.getState().nodes[nodeId])?.engine;
  if (engine && engine.threadId === threadId && !engine.launched) updateSession(nodeId, { engine: { ...engine, launched: true } });
}

/** The thread was deleted: nothing more comes of it, and nothing can be sent to it. */
function setGone(session: Session) {
  session.unfollow?.();
  session.unfollow = undefined;
  for (const settle of session.cut.values()) settle(false);
  session.cut.clear();
  chatStore.getState().setLink(session.nodeId, { state: "gone" });
}

/** What the app's link to the engine means for this chat. */
function hear(session: Session, link: EngineLink) {
  if (session.over) return;
  const { setLink, links } = chatStore.getState();
  // No engine brings a deleted chat back.
  if (links[session.nodeId]?.state === "gone") return;
  if (link.phase === "connected") {
    // Set up once: its stream takes the next connections up by itself, and says when the chat can talk again.
    if (session.projectId === undefined) void setUp(session);
  } else if (link.phase === "blocked") {
    setLink(session.nodeId, failedLink(link.error));
  } else if (link.phase === "waiting" && link.error !== null) {
    setLink(session.nodeId, failedLink(link.error));
  } else if (engineGetting.getState().now) {
    setLink(session.nodeId, { state: "getting", ...engineGetting.getState().now! });
  } else if (!FAILED.has(links[session.nodeId]?.state)) {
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
  if (code === "fetch") return { state: "getFailed", reason: whyNotGot(detail) };
  if (code === "owned") return { state: "error", message: t.owned };
  if (code === "version") return { state: "error", message: `${t.version} (${detail})` };
  return { state: "error", message: detail ?? messageOf(error) };
}

/** Why the engine could not be got, from the one word its error starts with (`agents::engine_fetch`). */
function whyNotGot(detail: string): string {
  const t = messages(engineMessages).notGot;
  const [, word, rest] = /^(\w+)\s*([\s\S]*)$/.exec(detail) ?? [];
  switch (word) {
    case "offline":
      return t.offline;
    case "cut":
      return t.cut;
    case "wrong":
      return t.wrong;
    case "refused":
      return t.refused(rest);
    case "room":
      return t.room(rest);
    case "disk":
      return t.disk(rest);
    default:
      return detail;
  }
}

async function setUp(session: Session) {
  const connection = engineLink.connection;
  if (!connection) return;
  /** Closed meanwhile, or lost: the next connection sets it up. */
  const gone = () => session.over || engineLink.connection !== connection;
  try {
    const { project, worktree } = await (session.workplace ??= workplaceOf(session.cwd));
    if (gone()) return;
    // Bound before the thread is launched, its first tool call already acting as this node: beside the project's lookup,
    // as neither waits for the other.
    const [projectId] = await Promise.all([ensureProject(connection, project), engineBindChat(session.nodeId, session.threadId, session.cwd)]);
    if (gone()) return;
    session.worktree = worktree;
    session.projectId = projectId;
    // Its kit, before a turn can start on it; one that cannot be is said, and the conversation still reads.
    await registerFor(session, ensureKit(connection, instanceOf(session.nodeId)));
    if (gone()) return;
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
    if (!session.met && session.openedAt !== undefined) logStage(nodeId, "ready to type", session.openedAt);
    session.met = true;
    if (isReady()) return;
    setLink(nodeId, { state: "ready" });
    void sendHeld(nodeId);
  };
  /** Before the chat can talk the failure is its link's; after, it is said in the chat. */
  const say = (error: unknown) => {
    if (isReady()) update(nodeId, (chat) => withError(chat, messageOf(error)));
    else setLink(nodeId, { state: "error", message: messageOf(error) });
  };
  session.unfollow = followStream(engineLink, {
    tag: "orchestration.subscribeThread",
    // The recent turns of a long chat are enough to open it: reading all of them took 3.6 MB at 1,000 tool calls. One that
    // is here whole already stays so when it is read again.
    payload: () => ({ threadId: session.threadId, acceptTextDeltas: true, ...(session.whole || (chatOf(nodeId).launched && !chatOf(nodeId).more) ? {} : { acceptBoundedSnapshot: true }) }),
    onValue: (item) => {
      const { kind, event } = (item ?? {}) as { kind?: unknown; event?: { type?: unknown; payload?: { role?: unknown } } };
      if (event?.type === "thread.deleted") return setGone(session);
      if (session.sentAt !== undefined && (kind === "text-delta" || (event?.type === "message.updated" && event.payload?.role === "assistant"))) {
        logStage(nodeId, "first reply", session.sentAt);
        session.sentAt = undefined;
      }
      const whole = !chatOf(nodeId).missed;
      update(nodeId, (chat) => applyItem(chat, item));
      settleSent(session, kind === "snapshot");
      // Its Claude session is named after a turn: kept on its card at a turn's end, for its terminal view (`./threadSession.ts`).
      const ended = event?.type === "run.updated" && isSettled(String((event.payload as { status?: unknown } | undefined)?.status));
      if (ended && engineLink.connection) void noteSession(engineLink.connection, nodeId, session.threadId, chatOf(nodeId).records.thread?.activeProviderThreadId);
      if (kind === "snapshot") {
        remember(session);
        // A chat from the list has no kit on its card: the thread says which, registered before a turn can start.
        if (engineLink.connection) void registerFor(session, ensureKit(engineLink.connection, instanceOf(nodeId)));
      }
      ready();
      // A piece of live text was lost: the thread is read again, whole.
      if (whole && chatOf(nodeId).missed) readAgain(session);
    },
    onRefused: (error) => {
      if (!isMissingThread(error)) return say(error);
      if (chatOf(nodeId).launched || sessionOf(nodesStore.getState().nodes[nodeId])?.engine?.launched) return setGone(session);
      settleSent(session, true);
      ready();
    },
    onBroken: say,
  });
}

/** Reads the older turns of chat `nodeId` too, where the engine left them out (`ChatState.more`): scrolled up to, or needed by what counts every turn. */
export function wholeChat(nodeId: string): void {
  const session = sessions.get(nodeId);
  if (!session || session.over || session.whole || !chatOf(nodeId).more || chatStore.getState().links[nodeId]?.state !== "ready") return;
  session.whole = true;
  follow(session);
}

/** The shortest time between two full reads of one thread: an engine that keeps losing pieces is not asked in a loop. */
const READ_EVERY = 2_000;

function readAgain(session: Session) {
  const wait = Math.min(READ_EVERY, Math.max(0, session.readAt + READ_EVERY - Date.now()));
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
const modelOf = (session: Session) => sessionOf(nodesStore.getState().nodes[session.nodeId])?.engine?.model ?? session.model;

/**
 * Sends one command about the chat's thread. False when the engine is out of reach, or refused it: its reason is then
 * said in the chat.
 */
export async function command(nodeId: string, what: { type: string } & Record<string, unknown>, commandId: string = crypto.randomUUID()): Promise<boolean> {
  const live = ready(nodeId);
  if (!live) return false;
  try {
    await live.connection.call("orchestration.dispatchCommand", { ...what, commandId, threadId: live.session.threadId });
    chatStore.getState().update(nodeId, withoutErrors);
    return true;
  } catch (error) {
    chatStore.getState().update(nodeId, (chat) => withError(chat, messageOf(error)));
    return false;
  }
}

interface How {
  /** Handed to the run under way instead of queued after it. */
  steer?: boolean;
  /** Another agent's words, not the person's. */
  by?: "agent";
  /** The person's words at a moment nobody pressed, a loop's: never held by a question, as nobody may be there to answer. */
  unattended?: boolean;
  /** The message's own ids, kept by its sender for a next try: the engine takes one message of one id once. */
  ids?: MessageIds;
  /** The browser the person wrote it in, not at the PC. */
  from?: FromBrowser;
}

const freshIds = (): MessageIds => ({ messageId: crypto.randomUUID(), commandId: crypto.randomUUID() });

type Outgoing = MessageIds & { text: string; files?: readonly SentFile[] };

/**
 * Hands a message to the engine: as the thread's first, which launches it, queued after the run under way, or given to
 * that run now. Returns why it did not arrive, null once it did. A call the connection was lost under says neither:
 * `onCut` hears it, and what the engine holds of the thread once it is back decides. `HELD`: the person gave up at the
 * question before it, which another agent's words never put, nor a loop's.
 */
async function deliver(session: Session, message: Outgoing, how: How, onCut: () => void = () => undefined): Promise<string | null | typeof HELD> {
  // Another agent's line, or dummyPlane's: marked the app's, so the conversation read back from its saved session still says so.
  if (how.by === "agent") markHanded(message.text);
  // And what went with it: that session holds each file as a line of text.
  if (message.files?.length) markSentFiles(message.text, message.files.map((file) => file.name));
  const live = ready(session.nodeId);
  // Switching to its terminal view (`./continueAsTerminal.ts`): its agent is being stopped, and must not start again.
  if (!live || isCarrying(session.nodeId)) return messages(engineMessages).notSent;
  /** The connection of the latest try. */
  let { connection } = live;
  try {
    const go = (on: Live, asks: boolean) => {
      connection = on.connection;
      return handTo(on, message, how, asks);
    };
    return await decidedFirst(live, how.by !== "agent" && !how.unattended, go, how.from);
  } catch (error) {
    const refusal = refusalIn(error);
    if (refusal) {
      setRefusal(session.nodeId, refusal);
      return refusal.text;
    }
    if (session.over) return messageOf(error);
    // The thread's launch by another message, which this one waited for, can have been cut as well.
    if (!connection.closed) return messageOf(error);
    onCut();
    const arrived = await new Promise<boolean>((resolve) => session.cut.set(message.messageId, resolve));
    return arrived ? null : messages(engineMessages).notArrived;
  }
}

type Live = NonNullable<ReturnType<typeof ready>>;

/** One try of `deliver`: why its kit could not be had, or null. Rejects with what the engine answered. */
async function handTo(live: Live, message: Outgoing, how: How, asks: boolean): Promise<string | null> {
  const { session, connection } = live;
  if (!chatOf(session.nodeId).launched) {
    await launch(live, message, how, asks);
    return null;
  }
  const refused = await registerFor(session, readyForTurn(connection, session.nodeId, asks));
  if (refused) return refused;
  try {
    await dispatch(live, message, how);
  } catch (error) {
    if (!isForgotten(error)) throw error;
    // The engine lost the kit's instance since it was registered: registered again, and the message sent anew.
    forgetKit(connection, instanceOf(session.nodeId));
    const why = await registerFor(session, ensureKit(connection, instanceOf(session.nodeId)));
    if (why) return why;
    await dispatch(live, { ...message, commandId: crypto.randomUUID() }, how);
  }
  return null;
}

/** Whether the chat's thread is being launched: the mode it starts in may have been read from its card already. */
export const isLaunching = (nodeId: string) => sessions.get(nodeId)?.launching !== undefined;

async function launch(live: Live, message: Outgoing, how: How, asks: boolean): Promise<void> {
  const { session, connection, projectId } = live;
  // A message sent while the thread's launch is under way waits for it: a second launch of one thread fails.
  while (session.launching) await session.launching.catch(() => undefined);
  if (chatOf(session.nodeId).launched) return dispatch(live, message, how);
  /** The engine had the thread: this launch was none, and its message goes as any other. */
  let had = false;
  // The account it starts on is kept, as a terminal's first launch notes it: its kit runs in that account's folder, and
  // every kit it moves to after.
  const account = launchAccount(sessionOf(nodesStore.getState().nodes[session.nodeId])?.accountId);
  if (account && !sessionOf(nodesStore.getState().nodes[session.nodeId])?.accountId) updateSession(session.nodeId, { accountId: account });
  const payload = sessionOf(nodesStore.getState().nodes[session.nodeId]);
  const sent = now();
  session.sentAt = sent;
  // Its kit first: no chat starts without the guard it brings.
  const launching = chatChoices(session.nodeId, payload)
    .then((choices) => chatKit(connection, session.nodeId, session.cwd, kitShapeOf(session.nodeId, payload), choices, asks))
    .then(async (instance) => {
      logStage(session.nodeId, "first message's kit", sent);
      // As its card says now, not when the message was sent: writing the kit takes seconds, and a mode picked meanwhile is the
      // one it starts in. One picked from here on is its next (`./chatModePicker.ts`).
      const mode = sessionOf(nodesStore.getState().nodes[session.nodeId])?.engine?.mode ?? payload?.engine?.mode;
      await connection.call("orchestration.launchThread", {
        commandId: message.commandId,
        threadId: session.threadId,
        projectId,
        // The chat's one name is its agent's, its card's (`@/chat/chatNames` follows a rename).
        title: payload?.name?.trim() || payload?.title?.trim() || titleOf(message.text) || message.files?.[0]?.name || "",
        modelSelection: modelSelection(modelOf(session), instance, payload?.engine?.effort),
        ...modeSettings(mode),
        workspaceStrategy: session.worktree ? { type: "existing_worktree", worktreePath: session.worktree.path, branch: session.worktree.branch } : { type: "root" },
        initialMessage: { messageId: message.messageId, text: message.text, attachments: message.files ?? [] },
      });
      const engine = sessionOf(nodesStore.getState().nodes[session.nodeId])?.engine;
      if (engine) updateSession(session.nodeId, { engine: { ...engine, instance } });
      setRefusal(session.nodeId, null);
    })
    .catch((error: unknown) => {
      if (!isThereAlready(error)) throw error;
      had = true;
    })
    .then(() => {
      if (session.over) return;
      chatStore.getState().update(session.nodeId, withLaunched);
      // The thread exists now: its stream, refused before, has something to follow.
      follow(session);
    });
  session.launching = launching;
  try {
    await launching;
  } finally {
    if (session.launching === launching) session.launching = undefined;
  }
  if (had) await dispatch(live, { ...message, commandId: crypto.randomUUID() }, how);
}

async function dispatch({ session, connection }: Live, { messageId, commandId, text, files = [] }: Outgoing, how: How): Promise<void> {
  const working = how.steer ? activeRun(chatOf(session.nodeId)) : undefined;
  await connection.call("orchestration.dispatchCommand", {
    type: "message.dispatch",
    // Another agent's line is not the person's word: what they held with Stop stays held.
    ...(how.by === "agent" ? { createdBy: "agent", creationSource: "mcp" } : { createdBy: "user", creationSource: "web" }),
    commandId,
    threadId: session.threadId,
    messageId,
    text,
    attachments: files,
    dispatchMode: working ? { type: "steer_active", targetRunId: working.id } : { type: "queue_after_active" },
  });
}

/**
 * The engine said what it holds of the thread (`whole`), or one more thing about it: a message cut on its way is settled,
 * and one that came back to the field, though the engine had it after all, leaves it again.
 */
function settleSent(session: Session, whole: boolean) {
  const { nodeId, cut } = session;
  const chat = chatOf(nodeId);
  const sending = sendingOf(nodeId);
  const known = [sending.field.returned, ...sending.sent].flatMap((message) => (message && holdsMessage(chat, message.messageId) ? [message.messageId] : []));
  const next = whole ? snapshotCame(sending, known) : confirmed(sending, known);
  if (next !== sending) chatStore.getState().setSending(nodeId, next);
  if (sending.field.returned?.files && !next.field.returned) forgetFiles(nodeId, sending.field.returned.files);
  for (const [id, settle] of [...cut]) {
    const arrived = holdsMessage(chat, id);
    if (!arrived && !whole) continue;
    cut.delete(id);
    settle(arrived);
  }
}

/**
 * `message` did not arrive: its words are back in an empty field, its files with them, or it stays in the chat as not
 * sent. `why`: said in the chat.
 */
function cameBack(nodeId: string, message: SentMessage, why?: string) {
  const after = notArrived(sendingOf(nodeId), message.messageId);
  chatStore.getState().setSending(nodeId, after);
  const stays = after.sent.some((one) => one.messageId === message.messageId);
  if (!stays && message.files) giveBackFiles(nodeId, message.files);
  chatStore.getState().update(nodeId, (chat) => {
    const back = stays ? withUnsent(chat, message.messageId) : withSendFailed(chat, message.messageId);
    return why === undefined ? back : withError(back, why);
  });
}

/** The chats whose model or effort was picked before their thread was read (`./chatCommands.ts`): it is told once they can talk. */
export const pickedEarly = new Set<string>();

/**
 * Sends the mode the person picked for a chat before a message of theirs goes. The mode's picker gives it
 * (`./chatModePicker.ts`), rather than be imported here: no tool of an agent's may lead to it.
 */
let modeFirst: (nodeId: string) => Promise<void> = () => Promise.resolve();
export const sendModeFirst = (send: typeof modeFirst) => void (modeFirst = send);

/** The chats whose messages written before they could talk are going now. */
const goingOut = new Set<string>();
const holdsBack = (nodeId: string) => goingOut.has(nodeId) || sendingOf(nodeId).sent.some((message) => message.state === "waiting");

/**
 * The chat can talk: what was picked for it before is told to its thread, then the messages written meanwhile go, one
 * after another, each as any message of the person's (its kit, the question before it, its launch). One that does not
 * arrive holds the others: they stay in the chat as not sent.
 */
async function sendHeld(nodeId: string): Promise<void> {
  if (goingOut.has(nodeId)) return;
  goingOut.add(nodeId);
  try {
    const engine = sessionOf(nodesStore.getState().nodes[nodeId])?.engine;
    if (engine && pickedEarly.delete(nodeId) && chatOf(nodeId).launched) {
      await command(nodeId, { type: "thread.model-selection.set", modelSelection: modelSelection(engine.model, instanceOf(nodeId), engine.effort) });
    }
    if (engine?.next && holdsBack(nodeId)) await modeFirst(nodeId);
    // Lost, closed or switching to its terminal view meanwhile: what waits still waits, and the next time it can talk takes it.
    while (ready(nodeId) && !isCarrying(nodeId)) {
      const { state, message } = release(sendingOf(nodeId));
      if (!message) break;
      chatStore.getState().setSending(nodeId, state);
      if (await handOver(nodeId, message, {})) continue;
      for (const one of sendingOf(nodeId).sent) if (one.state === "waiting") cameBack(nodeId, one);
      break;
    }
  } catch (error) {
    chatStore.getState().update(nodeId, (chat) => withError(chat, messageOf(error)));
  } finally {
    goingOut.delete(nodeId);
  }
  // It could talk again while the last one was on its way.
  if (holdsBack(nodeId) && ready(nodeId) && !isCarrying(nodeId)) await sendHeld(nodeId);
}

/** Keeps what is written in the field, its files with it, as a message that goes once the chat can talk. */
function holdDraft(nodeId: string): boolean {
  const files = filesToHold(nodeId);
  if (!files) return false;
  const { state, message } = send(sendingOf(nodeId), freshIds(), files);
  if (!message) return false;
  const { setSending, setFiles, update } = chatStore.getState();
  setSending(nodeId, hold(state, message.messageId));
  setFiles(nodeId, []);
  update(nodeId, (chat) => withWaiting(withSent(chat, message.messageId, message.text, message.files), message.messageId));
  heardFrom(nodeId, message.text);
  personSaid(nodeId, message.text);
  return true;
}

/** Sends what the person wrote: `message` is in `sentMessages` already, its field emptied. */
async function handOver(nodeId: string, written: SentMessage, how: How): Promise<boolean> {
  const live = ready(nodeId);
  if (!live) return false;
  const { update, setSending } = chatStore.getState();
  let message = written;
  update(nodeId, (chat) => withSent(chat, message.messageId, message.text, message.files));
  if (message.files?.some((file) => file.here)) {
    try {
      const files = await filesUp(nodeId, message.files);
      if (live.session.over) return false;
      message = { ...message, files };
    } catch (error) {
      if (!live.session.over) cameBack(nodeId, message, messageOf(error));
      return false;
    }
    setSending(nodeId, withFiles(sendingOf(nodeId), message.messageId, message.files ?? []));
    update(nodeId, (chat) => withSent(chat, message.messageId, message.text, message.files));
  }
  const why = await deliver(live.session, { ...message, text: withOwedNote(nodeId, message.text) }, how, () => setSending(nodeId, callCut(sendingOf(nodeId), message.messageId)));
  if (why === null) noteTold(nodeId, message.text);
  if (live.session.over) return why === null;
  if (why === null) {
    setSending(nodeId, confirmed(sendingOf(nodeId), [message.messageId]));
    update(nodeId, withoutErrors);
    return true;
  }
  cameBack(nodeId, message, why === HELD ? undefined : why);
  return false;
}

const asksNow = (nodeId: string, threadId: string) => waitingOn(threadId, chatOf(nodeId)).approvals;

/** A message takes the place of an answer: the agent would otherwise wait on it, and the message behind the agent. */
async function declineAsked(nodeId: string, threadId: string): Promise<boolean> {
  for (const { requestId } of asksNow(nodeId, threadId)) {
    if (!(await answerChat(nodeId, requestId, "decline"))) return false;
  }
  return true;
}

/**
 * Sends words the person wrote elsewhere than in the chat's field (a browser), as the field does, what is written there
 * left alone. `ids`: the message's own, which the engine takes once. False when they did not go, the reason in the chat.
 */
export async function sendWords(nodeId: string, text: string, ids: MessageIds, from?: FromBrowser): Promise<boolean> {
  const live = ready(nodeId);
  if (!live || !text.trim() || isCarrying(nodeId) || !(await declineAsked(nodeId, live.session.threadId))) return false;
  heardFrom(nodeId, text);
  personSaid(nodeId, text);
  return sendChat(nodeId, text, { ids, from });
}

/**
 * Sends what is written in the chat's field with the files attached to it, and empties it at once. False when nothing
 * went (a file still going up holds the message), or when it did not arrive: all of it is then back in the field, or stays in the chat as not sent when something else is being written.
 */
export async function sendDraft(nodeId: string, how: How = {}): Promise<boolean> {
  // Switching views: what is written stays in the field, for the view it lands in.
  if (isCarrying(nodeId)) return false;
  // Removed from this PC: this message asks for the engine again, and goes once the chat can talk.
  if (chatStore.getState().links[nodeId]?.state === "removed" && !(await backAgain(nodeId))) return false;
  // The engine starts, or messages written before it did are going: this one waits its turn behind them.
  if (sessions.has(nodeId) && (isStarting(nodeId) || (ready(nodeId) && holdsBack(nodeId)))) {
    if (!holdDraft(nodeId)) return false;
    if (ready(nodeId)) void sendHeld(nodeId);
    return true;
  }
  const live = ready(nodeId);
  const nothing = () => !filesToSend(nodeId) || (!sendingOf(nodeId).field.text.trim() && filesToSend(nodeId)?.length === 0);
  if (!live || nothing()) return false;
  // Waited for only when something is asked: the field empties at once, or a second Enter would send it twice.
  if (asksNow(nodeId, live.session.threadId).length > 0 && !(await declineAsked(nodeId, live.session.threadId))) return false;
  const files = filesToSend(nodeId);
  if (!files) return false;
  const { state, message } = send(sendingOf(nodeId), freshIds(), files);
  if (!message) return false;
  chatStore.getState().setSending(nodeId, state);
  chatStore.getState().setFiles(nodeId, []);
  // A chat has no hook to report what it was told: its field's words are read here, and its first one seeds its quick
  // note as a terminal's first prompt does.
  heardFrom(nodeId, message.text);
  personSaid(nodeId, message.text);
  return handOver(nodeId, message, how);
}

/** Sends again a message that stayed in the chat as not sent. */
export async function sendAgain(nodeId: string, messageId: string): Promise<boolean> {
  const waits = sessions.has(nodeId) && isStarting(nodeId);
  if (!waits && !ready(nodeId)) return false;
  const { state, message } = again(sendingOf(nodeId), messageId);
  if (!message) return false;
  if (waits) {
    chatStore.getState().setSending(nodeId, hold(state, messageId));
    chatStore.getState().update(nodeId, (chat) => withWaiting(withSent(chat, messageId, message.text, message.files), messageId));
    return true;
  }
  chatStore.getState().setSending(nodeId, state);
  return handOver(nodeId, message, {});
}

/** The person closed what the chat said went wrong. */
export const clearErrors = (nodeId: string) => chatStore.getState().update(nodeId, withoutErrors);

/** Drops a message that stayed in the chat as not sent, or that waits for the engine. */
export function discardUnsent(nodeId: string, messageId: string) {
  const before = sendingOf(nodeId);
  const after = discard(before, messageId);
  if (after === before) return;
  chatStore.getState().setSending(nodeId, after);
  chatStore.getState().update(nodeId, (chat) => withSendFailed(chat, messageId));
}

/**
 * Sends `text` as a message of the person's, the field left alone. False when it did not arrive: the message is taken
 * back and the reason said in the chat.
 */
export async function sendChat(nodeId: string, text: string, how: How = {}): Promise<boolean> {
  const live = ready(nodeId);
  if (!live || !text.trim() || isCarrying(nodeId)) return false;
  const { update } = chatStore.getState();
  // A turn dummyPlane stopped reads to the agent as stopped by the user: the next message says who did, in plain sight.
  const said = withOwedNote(nodeId, text);
  const message = { ...(how.ids ?? freshIds()), text: said };
  update(nodeId, (chat) => withSent(chat, message.messageId, said, undefined, how.by === "agent" ? "agent" : undefined));
  const why = await deliver(live.session, message, how);
  if (why === null) {
    noteTold(nodeId, text);
    return true;
  }
  if (live.session.over) return false;
  update(nodeId, (chat) => {
    const back = withSendFailed(chat, message.messageId);
    // Another agent's line: its sender hears it did not arrive and tries again, and the person can do nothing about it.
    // A chat that never started still says why.
    return why === HELD || (how.by === "agent" && chat.launched) ? back : withError(back, why);
  });
  return false;
}

/** How long a line waits for its chat to be able to talk: past it, its sender keeps it. */
const LINE_WAIT = 60_000;

/** Asks for the removed engine again. True once the chat can talk, however long the download takes. */
function backAgain(nodeId: string): Promise<boolean> {
  const standing = () => {
    const state = chatStore.getState().links[nodeId]?.state;
    if (state === "ready") return true;
    return state === undefined || state === "gone" || FAILED.has(state) ? false : null;
  };
  // Nothing else does: an open chat is no new one.
  engineLink.want();
  const now = standing();
  if (now !== null) return Promise.resolve(now);
  return new Promise((resolve) => {
    const unhear = chatStore.subscribe(() => {
      const reached = standing();
      if (reached === null) return;
      unhear();
      resolve(reached);
    });
  });
}

/** The chat can talk, opened first if nobody did: false when it cannot be reached, or took too long. */
function reachable(nodeId: string): Promise<boolean> {
  const payload = sessionOf(nodesStore.getState().nodes[nodeId]);
  if (!sessions.has(nodeId) && payload) openChat(nodeId, payload);
  // A line is a message too: it asks for a removed engine again.
  if (chatStore.getState().links[nodeId]?.state === "removed") engineLink.want();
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
 * A line dummyPlane hands the chat: the command bar's text is the person's word, and what another agent says is not
 * (`by`). The chat is opened for it when nobody did. Rejects when it did not reach the engine, for the caller to keep it
 * or say so.
 */
export async function sendChatLine(nodeId: string, text: string, how: How = {}): Promise<void> {
  if (!(await reachable(nodeId)) || !(await sendChat(nodeId, text, how))) throw new Error(messages(engineMessages).notSent);
}

/**
 * Stops the run under way, and holds what waits its turn: a message sent before the stop must not start right after it
 * (`resumeQueue` lets it go on). The engine can take seconds to settle the run: the chat reads Stopping until it does.
 * `by`: who asks, which the engine keeps with the run (`./stops.ts`): only the person's own makes it read Stopped.
 */
export async function stopChat(nodeId: string, by: StopBy) {
  const live = ready(nodeId);
  const run = activeRun(chatOf(nodeId));
  if (!live || !run) return;
  const { update } = chatStore.getState();
  update(nodeId, (chat) => withStopAsked(chat, run.id));
  try {
    await live.connection.call("orchestration.dispatchCommand", { type: "run.interrupt", commandId: crypto.randomUUID(), threadId: live.session.threadId, runId: run.id, holdQueue: true, ...stopReason(by) });
  } catch (error) {
    update(nodeId, (chat) => withError(withStopFailed(chat, run.id), messageOf(error)));
  }
}

/**
 * Allow what the agent asked, this once (`accept`) or for the rest of the chat (`acceptForSession`), or Deny it
 * (`decline`), with the person's words when the request takes them. False when the answer did not reach the engine.
 */
export async function answerChat(nodeId: string, requestId: string, decision: "accept" | "acceptForSession" | "decline", feedback?: string): Promise<boolean> {
  return command(nodeId, { type: "runtime-request.respond", requestId, decision, ...(feedback ? { feedback } : {}) });
}

/** Chat `nodeId` has an agent of its own to restart: the engine had its thread, and nothing of it works now. */
export const restartable = (nodeId: string): boolean => chatOf(nodeId).launched && activeRun(chatOf(nodeId)) === undefined;

/**
 * Restarts chat `nodeId`'s agent, as a terminal's Restart does its CLI: the engine ends its agent's session (what a closed
 * chat's agent is ended with, `tellToStop`), and the next message starts one anew on the same conversation. Only at rest:
 * at work, Stop comes first. False when there was nothing to restart, or the engine refused.
 */
export async function restartChat(nodeId: string): Promise<boolean> {
  const live = ready(nodeId);
  if (!live || !restartable(nodeId)) return false;
  const { connection, session } = live;
  const { threadId } = session;
  try {
    const open = openSessions(await connection.call("orchestration.getThreadProjection", { threadId, fields: ["providerSessions"] }));
    await detachSessions(connection, threadId, open);
    return true;
  } catch (error) {
    chatStore.getState().update(nodeId, (chat) => withError(chat, messageOf(error)));
    return false;
  }
}
