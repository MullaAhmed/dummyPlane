/**
 * The app's side of the bridge with the Chat view's client (its other side: t3/bridge.ts, inside the page). The canvas
 * and the client are two views of the same chats:
 * - a card's chat opened in the view, or a link shown (`./show.ts`), moves the client's router to that thread;
 * - the thread on the client's screen is the view's chat: the canvas's selection, the seen state and the Agents panel
 *   follow it; Show on canvas in its slot goes to the card;
 * - each chat's agent (its name, state, steps, board card, report, memory) is told to the client, which shows it in the thread;
 * - a conversation a terminal on the canvas writes is told by its session: the client shows its imported thread read
 *   only, and Show on canvas goes to the terminal;
 * - the app's colours (Calm, Expressive) are laid over the client's own variables, live.
 */
import { fullAutoLinesOf, fullAutoLinesStore } from "@/agents/fullAutoLines";
import { stateWords } from "@/agents/messages";
import { setSplit, splitStore } from "@/lib/split";
import { isWidthKey, keepFolds, panelWidthsToDrop, readFolds, readWidth, splitKeyOf } from "./layout";
import { currentTheme, themeStore } from "@/app/theme";
import { copyMessage, selectCopyStore } from "@/app/selectCopySetting";
import { engineMessages } from "@/engine/messages";
import { isEnginePayload } from "@/engine/nodes";
import { messages } from "@/i18n";
import { heldBy } from "@/kanban/carriedCards";
import { clientColours } from "./colours";
import { agentMarks, whoSent, type AgentMark } from "@/engine/together/sender";
import type { ChatMessage } from "@/engine/reducer";
import { handedAs, type Handed } from "@/engine/together/handed";
import { agentActivityStore } from "@/store/agentActivity";
import { agentRamStore } from "@/store/agentRam";
import { asideNodeOf } from "@/engine/chatAside";
import { chatStore } from "@/engine/chatStore";
import { waitingOn } from "@/engine/chatView";
import { continueAsChat, whyNotConvertible } from "@/engine/continueAsChat";
import { toastError } from "@/lib/errorToast";
import { terminalOfImport } from "@/engine/terminalImports";
import { nodeNameOf, nodesStore, sessionOf, terminalOf } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import { chatViewStore, showOnCanvas } from "../chatViewStore";
import { viewportCenter } from "@/agents/placement";
import { canvasStore } from "@/canvas/canvasStore";
import { chatChanges } from "@/engine/manage/live";
import { openThread } from "@/engine/openThread";
import { currentWorkArea } from "@/shell/lane";
import { cardsOfChats } from "../list/canvasChats";
import { chatListMessages } from "../list/messages";
import { chatMessages } from "../messages";
import { dockStore, terminalsIn, toggleDock } from "../terminal/dock";
import { backendStore } from "@/engine/browser/backend";
import { createWishGate, framedBrowserStore, takeWish } from "./framedBrowserStore";

/** What the page says. */
type FromClient = { dpClient: true; hello?: true; route?: string; canvas?: string; back?: string; ready?: true; pressed?: boolean; layout?: { key: string; width: number }; folds?: unknown; terminal?: { threadId: string | null; open: boolean }; who?: unknown; browser?: unknown };

/** The most messages one question of the page's may ask about, and the longest text read. */
const WHO_MOST = 200;
const WHO_LONGEST = 200_000;

/**
 * What dummyPlane handed of each message the page asks about (`who`: `{ id, text }`, messages of a conversation read
 * back from a saved session, whose sender the engine does not know): "line", "note" or null, by id (`../../engine/together/handed.ts`).
 * The marks stay in the app: the page learns only the answer for the words it shows.
 */
export function handedMessage(who: unknown) {
  const marks: Record<string, Handed | null> = {};
  for (const one of Array.isArray(who) ? who.slice(0, WHO_MOST) : []) {
    const { id, text } = (one ?? {}) as { id?: unknown; text?: unknown };
    if (typeof id === "string" && typeof text === "string" && text.length <= WHO_LONGEST) marks[id] = handedAs(text);
  }
  return { dp: "handed", marks } as const;
}

export function themeMessage() {
  const style = getComputedStyle(document.documentElement);
  return { dp: "theme", scheme: currentTheme(), vars: clientColours((name) => style.getPropertyValue(name).trim()) } as const;
}

/**
 * The words a message another agent sent is shown with, as the app's own feed says them (`../SenderRow.tsx`): "sent a
 * message", "reported: done". A report's words hold `{status}` for its status's word.
 */
export function wordsMessage() {
  const t = messages(chatMessages).sender;
  return { dp: "words", sender: { message: t.message, task: t.task, report: t.report("{status}"), status: { ...t.status }, app: t.app, claimed: t.claimed("{name}"), claimedApp: t.claimed(null), unchecked: t.unchecked, stopped: t.stopped, more: t.more, open: t.open, fold: t.fold }, closed: messages(chatMessages).client.closed } as const;
}

/** The marks of a chat's agents, in the order they first spoke, as its card's feed reads them. */
const marksKept = new WeakMap<object, Record<string, AgentMark>>();
function marksOf(entries: readonly { kind: string }[]): Record<string, AgentMark> {
  const kept = marksKept.get(entries);
  if (kept) return kept;
  const names = entries.flatMap((entry) => {
    if (entry.kind !== "message") return [];
    const message = entry as ChatMessage;
    if (message.role !== "user" || (!message.by && !message.origin)) return [];
    const { sender } = whoSent(message);
    return sender?.from === "agent" ? [sender.name] : [];
  });
  const marks = agentMarks(names);
  marksKept.set(entries, marks);
  return marks;
}

/** Every chat of the open canvases, as the client's slot shows it. */
export function agentsMessage() {
  const { nodes, isClosed } = nodesStore.getState();
  const activities = agentActivityStore.getState().activities;
  const ram = agentRamStore.getState().shown;
  const words = messages(stateWords);
  const agents = Object.entries(nodes).flatMap(([nodeId, record]) => {
    const payload = terminalOf(record);
    if (!payload || !isEnginePayload(payload) || isClosed(nodeId) || !payload.engine) return [];
    const held = heldBy(nodeId)[0];
    const board = held && nodes[held.boardId];
    const activity = activities[nodeId]?.activity ?? "idle";
    // The guard's questions: answered in dummyPlane alone, the client shows a way to its card instead (N6).
    const chat = chatStore.getState().chats[nodeId];
    const guarded = chat ? waitingOn(payload.engine.threadId, chat).approvals.flatMap((one) => (one.guarded ? [one.requestId] : [])) : [];
    return [
      {
        threadId: payload.engine.threadId,
        ...(guarded.length > 0 ? { guarded } : {}),
        // Its agents' marks, as the card draws them: two agents of one chat differ (`agentMarks`).
        ...(chat ? { marks: marksOf(chat.entries) } : {}),
        name: nodeNameOf(record) ?? payload.name ?? "",
        state: activity === "working" ? words.working : activity === "waiting" ? words.waiting : words.ready,
        // What waits on the person in dummyPlane (an approval, the Library's question, the Decider's ask), as the card says.
        ...(activity === "waiting" ? { waiting: activities[nodeId]?.message ?? words.waiting } : {}),
        // What its process holds, as the canvas's RAM chip says it.
        ...(ram[nodeId] ? { memory: ram[nodeId].text } : {}),
        steps: (payload.steps ?? []).map((step) => ({ title: step.title, state: step.state })),
        ...(board?.kind === "kanban"
          ? { card: { title: held.card.title, board: board.payload.title ?? "", column: board.payload.columns.find((column) => column.cardIds.includes(held.card.id))?.title ?? "" } }
          : {}),
        ...(payload.lastReport?.summary ? { report: { word: (words as Record<string, string>)[payload.lastReport.status] ?? "", summary: payload.lastReport.summary } } : {}),
        // Full auto's quiet lines, from the app alone (`@/agents/fullAutoLines`): the page shows them where they happened.
        ...(fullAutoLinesOf(nodeId).length > 0 ? { fullAuto: fullAutoLinesOf(nodeId).map(({ id, at, text }) => ({ id, at, text })) } : {}),
      },
    ];
  });
  // Chats switched to terminal view: their own thread is read only here while the terminal goes on (`@/engine/chatAside`).
  const aside = Object.entries(nodes).flatMap(([nodeId, record]) => {
    const payload = terminalOf(record);
    const threadId = payload?.chatAside?.threadId;
    if (!payload || !threadId || isClosed(nodeId)) return [];
    const activity = activities[nodeId]?.activity ?? "idle";
    return [
      {
        threadId,
        name: nodeNameOf(record) ?? payload.name ?? "",
        state: activity === "working" ? words.working : activity === "waiting" ? words.waiting : words.ready,
        readOnly: messages(engineMessages).terminal.why.inTerminal,
        // The way back, as the own Chat view gives it (`../InTerminalView.tsx`): why not now, when it cannot.
        back: { label: messages(engineMessages).terminal.backToChat, why: whyNotConvertible(nodeId) ?? null },
        ...(ram[nodeId] ? { memory: ram[nodeId].text } : {}),
        steps: (payload.steps ?? []).map((step) => ({ title: step.title, state: step.state })),
      },
    ];
  });
  // Plain terminal agents: their imported threads are read only (`@/engine/terminalImports`).
  const terminals = Object.entries(nodes).flatMap(([nodeId, record]) => {
    const payload = sessionOf(record);
    if (!payload?.sessionId || isEnginePayload(payload) || isClosed(nodeId)) return [];
    const activity = activities[nodeId]?.activity ?? "idle";
    return [
      {
        session: payload.sessionId,
        name: nodeNameOf(record) ?? payload.name ?? "",
        state: activity === "working" ? words.working : activity === "waiting" ? words.waiting : words.ready,
        readOnly: messages(engineMessages).clientGate.inTerminal,
        ...(ram[nodeId] ? { memory: ram[nodeId].text } : {}),
        steps: (payload.steps ?? []).map((step) => ({ title: step.title, state: step.state })),
      },
    ];
  });
  // What the client's list shows: the canvas's chats alone, read as the own list reads them (`../list/canvasChats.ts`).
  const { cards, unlaunched } = cardsOfChats(nodes, isClosed, workspacesStore.getState().workspaces);
  // A card whose thread the engine does not have yet is not one the list could load.
  const listed = Object.keys(cards).filter((threadId) => !unlaunched.has(threadId));
  // Who spawned whom: each family lists as its tree in its group (t3/families.ts).
  const parents = Object.fromEntries(Object.entries(cards).flatMap(([threadId, card]) => (card.parent ? [[threadId, card.parent]] : [])));
  return { dp: "agents", agents: [...agents, ...aside], terminals, listed, parents } as const;
}

/** A chat in terminal view goes back to chat view from the client's slot, as from the own Chat view's banner. */
async function goBack(threadId: string) {
  const nodeId = asideNodeOf(threadId);
  if (!nodeId) return;
  const name = nodeNameOf(nodesStore.getState().nodes[nodeId]) ?? "";
  const done = await continueAsChat(nodeId).catch((error: unknown) => ({ ok: false as const, why: String(error) }));
  if (!done.ok) toastError(messages(engineMessages).terminal.failedBack(name), { error: done.why });
}

/**
 * The card of a chat the canvas closed, placed again when the client opens it (its search still finds it, marked
 * Closed): the canvas and the Chat view show the same agents. Only a chat of the engine's list: never a sub-agent of
 * T3's own (seen inside its parent), nor a terminal's imported conversation.
 */
async function bringBack(threadId: string) {
  const chat = chatChanges.view()[threadId];
  const { activeId } = workspacesStore.getState();
  if (!chat || chat.inside || threadId.startsWith("import:") || asideNodeOf(threadId) || activeId === null) return;
  try {
    const card = await openThread(activeId, threadId, viewportCenter(canvasStore.getState().view, currentWorkArea()));
    if (card) chatViewStore.setState({ nodeId: card.nodeId });
  } catch (error) {
    toastError(messages(chatListMessages).openFailed, { error });
  }
}

/** The node of the chat on thread `threadId`, if it has a card. */
const nodeOfThread = (threadId: string) =>
  Object.entries(nodesStore.getState().nodes).find(([id, record]) => !nodesStore.getState().isClosed(id) && terminalOf(record)?.engine?.threadId === threadId)?.[0];

/** Whether the page's right panel shows the app's own browser (Windows, its switch on) in place of T3's. */
export const browserMessage = () => ({ dp: "browser", native: backendStore.getState().native === true });

/** The thread a path of the client names (`/<environmentId>/<threadId>`). */
export function threadOfPath(path: string, environmentId: string): string | undefined {
  const [env, thread, ...rest] = path.split("/").filter(Boolean).map(decodeURIComponent);
  return env === environmentId && thread && rest.length === 0 ? thread : undefined;
}

export const pathOfThread = (environmentId: string, threadId: string) => `/${encodeURIComponent(environmentId)}/${encodeURIComponent(threadId)}`;

let frame: { window: Window; origin: string } | null = null;

/** Sends to the client, once its page is there. */
export function tellClient(message: object) {
  frame?.window.postMessage(message, frame.origin);
}

/** The client's terminal drawer opens dummyPlane's own dock under the page: the engine's terminal is not served. */
function followDrawer({ threadId, open }: { threadId: string | null; open: boolean }) {
  if (open === dockStore.getState().open) return;
  if (!open) return dockStore.setState({ open: false });
  const nodeId = threadId ? nodeOfThread(threadId) : undefined;
  const { nodes, isClosed } = nodesStore.getState();
  const folder = nodeId ? terminalOf(nodes[nodeId])?.cwd : undefined;
  if (!nodeId || !folder) return;
  toggleDock(nodeId, terminalsIn(folder, { nodes, isClosed, workspaces: workspacesStore.getState().workspaces }).length === 0);
}

/** Ties the frame to the app; returns the unhooking. */
export function connectClient(iframe: HTMLIFrameElement, url: string, environmentId: string): () => void {
  const origin = new URL(url).origin;
  // A press that began in the page (its sidebar's edge) and was let go over the app, outside the frame, is heard here
  // and never by the page, which would follow the pointer for ever: the page is told where, and ends its drag.
  let pressed = false;
  const onRelease = ({ clientX, clientY }: PointerEvent) => {
    if (!pressed) return;
    pressed = false;
    const frameAt = iframe.getBoundingClientRect();
    tellClient({ dp: "release", x: clientX - frameAt.left, y: clientY - frameAt.top });
  };
  window.addEventListener("pointerup", onRelease, true);
  // The built-in browser over T3's right panel (`./framedBrowserStore.ts`): the thread the frame shows, and the page's wishes.
  let onScreen: string | undefined;
  const wishes = createWishGate();
  const onMessage = (event: MessageEvent<FromClient>) => {
    if (event.source !== iframe.contentWindow || event.origin !== origin || !event.data?.dpClient) return;
    const message = event.data;
    if (typeof message.pressed === "boolean") pressed = message.pressed;
    // The groups folded in T3's list now: kept as its widths are.
    const folds = message.folds === undefined ? null : readFolds(message.folds);
    if (folds) keepFolds(folds);
    // A column of T3's the person resized: its width is kept here, for the next page (`./layout.ts`).
    if (message.layout && isWidthKey(message.layout.key) && readWidth(message.layout.width) !== null) {
      setSplit(splitKeyOf(message.layout.key), readWidth(message.layout.width));
      for (const old of panelWidthsToDrop(splitStore.getState().sizes)) setSplit(old, null);
    }
    // The page learns the app's origin from this answer: the browser stamps it, and the page checks it against the
    // origins the proxy wrote into it (`t3/bridge.ts`). Sent to the proxy's origin alone.
    if (message.hello) iframe.contentWindow?.postMessage({ dp: "hello" }, origin);
    if (message.ready) {
      frame = { window: iframe.contentWindow!, origin };
      tellClient(themeMessage());
      tellClient(wordsMessage());
      tellClient(copyMessage());
      tellClient(agentsMessage());
      tellClient(browserMessage());
    }
    if (message.browser !== undefined) {
      const at = iframe.getBoundingClientRect();
      takeWish(wishes, message.browser, { width: at.width, height: at.height }, onScreen);
    }
    if (typeof message.route === "string") {
      onScreen = threadOfPath(message.route, environmentId);
      if (framedBrowserStore.getState().wish?.threadId !== onScreen) framedBrowserStore.setState({ wish: null });
      const nodeId = (() => {
        const thread = threadOfPath(message.route, environmentId);
        return thread ? nodeOfThread(thread) : undefined;
      })();
      // The view's chat follows the client's, without a navigation back to it.
      if (nodeId && chatViewStore.getState().nodeId !== nodeId) chatViewStore.setState({ nodeId });
      // A chat whose card was closed, opened from the client's search: its card comes back to the canvas.
      const thread = threadOfPath(message.route, environmentId);
      if (thread && !nodeId) void bringBack(thread);
    }
    if (message.terminal && typeof message.terminal.open === "boolean") followDrawer(message.terminal);
    if (typeof message.back === "string") void goBack(message.back);
    if (message.who !== undefined) tellClient(handedMessage(message.who));
    if (typeof message.canvas === "string") {
      const nodeId = nodeOfThread(message.canvas) ?? asideNodeOf(message.canvas) ?? terminalOfImport(message.canvas);
      if (nodeId) showOnCanvas(nodeId);
    }
  };
  window.addEventListener("message", onMessage);
  // The agents and the colours, as they change.
  let queued = false;
  const sendAgents = () => {
    if (queued) return;
    queued = true;
    setTimeout(() => {
      queued = false;
      tellClient(agentsMessage());
    }, 250);
  };
  const unsubscribe = [
    nodesStore.subscribe(sendAgents),
    workspacesStore.subscribe((state, before) => state.workspaces !== before.workspaces && sendAgents()),
    agentActivityStore.subscribe(sendAgents),
    // Each sample changes its count; only a changed figure is told.
    agentRamStore.subscribe((state, before) => state.shown !== before.shown && sendAgents()),
    fullAutoLinesStore.subscribe(sendAgents),
    themeStore.subscribe(() => requestAnimationFrame(() => tellClient(themeMessage()))),
    backendStore.subscribe((state, before) => state.native !== before.native && tellClient(browserMessage())),
    selectCopyStore.subscribe(() => tellClient(copyMessage())),
  ];
  return () => {
    window.removeEventListener("message", onMessage);
    window.removeEventListener("pointerup", onRelease, true);
    for (const off of unsubscribe) off();
    frame = null;
    framedBrowserStore.setState({ wish: null });
  };
}
