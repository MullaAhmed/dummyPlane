/**
 * The app's side of the bridge with the Chat view's client (its other side: t3/bridge.ts, inside the page). The canvas
 * and the client are two views of the same chats:
 * - a card's chat opened in the view, or a link shown (`./show.ts`), moves the client's router to that thread;
 * - the thread on the client's screen is the view's chat: the canvas's selection, the seen state and the Agents panel
 *   follow it; Show on canvas in its slot goes to the card;
 * - what a chat's thread must say of its agent (it waits on the person, it is read only) is told to the client; its name,
 *   state and work stand in the app's own bar over the page (`../side/SideBar.tsx`);
 * - a question a reply only ends on is asked over the page's field as on the card, answered and put aside here (`./asks.ts`);
 * - a conversation a terminal on the canvas writes is told by its session: the client shows its imported thread read
 *   only, and Show on canvas goes to the terminal;
 * - the app's colours (Calm, Expressive) are laid over the client's own variables, live, and its background is drawn under
 *   the page, when it is a picture (`./ground.ts`).
 */
import { appCommand } from "@/engine/appCommandText";
import { runAppCommand } from "@/engine/appCommands";
import { earlierLine, openEarlier } from "@/engine/earlierConversation";
import { offerCard } from "@/engine/offerCard";
import { SquareTerminal } from "lucide-react";
import { createElement } from "react";
import { createStore } from "zustand";
import { fullAutoLinesOf, fullAutoLinesStore } from "@/agents/fullAutoLines";
import { stateWords } from "@/agents/messages";
import { setSplit, splitStore } from "@/lib/split";
import { errorWords } from "../plainError";
import { onAsked, takeAsked } from "./files";
import { sayChangesGone } from "./changesGone";
import { isWidthKey, keepFolds, keepSidebar, panelWidthsToDrop, readFolds, readSidebar, readWidth, splitKeyOf } from "./layout";
import { pressFromPage } from "./pageKeys";
import { keepSetting } from "./pageSettings";
import { onChatSettingSet, pageValues } from "@/settings/chatSettings";
import { pageAsksStore, takePageAsks } from "./pageAsks";
import { groundStore } from "@/app/ground";
import { currentPalette, currentTheme, themeStore } from "@/app/theme";
import { copyMessage, selectCopyStore } from "@/app/selectCopySetting";
import { engineMessages } from "@/engine/messages";
import { isEnginePayload } from "@/engine/nodes";
import { messages } from "@/i18n";
import { clientColours, type PageAt } from "./colours";
import { groundFor, hasPicture } from "./ground";
import { tellToasts } from "./toasts";
import { chatVeilStore, readVeils } from "./veil";
import { agentMarks, whoSent, type AgentMark } from "@/engine/together/sender";
import type { ChatMessage, ChatState } from "@/engine/reducer";
import { readAttached, type NamedFile } from "@/engine/together/attached";
import { handedAs, type Handed } from "@/engine/together/handed";
import { agentActivityStore } from "@/store/agentActivity";
import { asideNodeOf } from "@/engine/chatAside";
import { chatStore } from "@/engine/chatStore";
import { waitingOn } from "@/engine/chatView";
import { continueAsChat, whyNotConvertible } from "@/engine/continueAsChat";
import { toastError } from "@/lib/errorToast";
import { toast } from "sonner";
import { waitingLine } from "@/engine/agentState";
import type { SettingsSectionId } from "@/settings/sectionIds";
import { openSettings, openSettingsAt } from "@/settings/settingsStore";
import { placeOfPageSetting } from "@/settings/pageRows";
import { openLibrary } from "@/libraryPage/libraryPageStore";
import { openUsage } from "@/usagePage/usagePageStore";
import { terminalOfImport } from "@/engine/terminalImports";
import { nodeNameOf, nodesStore, sessionOf, terminalOf } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import { chatViewStore, followChat, showOnCanvas } from "../chatViewStore";
import { canvasAgentsStore, knownNode, knownNodes } from "@/agents/canvasAgents";
import { centerOf, readCardsOf } from "@/engine/cardsAnywhere";
import { everyWorkspace, projectIdOf, projectPathOf, workspacesBeside } from "@/store/places";
import { projectsStore } from "@/store/projects";
import { screenProjectId, screenTabId } from "@/store/screen";
import { chatChanges } from "@/engine/manage/live";
import { placeCard } from "@/engine/archivedCards";
import { cardsOfChats } from "../list/canvasChats";
import { doingOf } from "../list/doing";
import { otherAgents } from "../list/otherAgents";
import { terminalStatusStore } from "@/store/terminalStatus";
import { chatListMessages } from "../list/messages";
import { chatMessages } from "../messages";
import { dockStore, terminalsIn, toggleDock } from "../terminal/dock";
import { textQuestionsStore } from "@/store/textQuestions";
import { answerPlan, planFor } from "./plans";
import { restoreBlockOf } from "@/engine/restoreBlock";
import { chatMenuOf, chatMenuWords, runChatRow } from "./chatMenu";
import { newKinds, startKind } from "./newKinds";
import { backendStore } from "@/engine/browser/backend";
import { judge } from "@/engine/clientGate";
import { retryEngine } from "@/engine/trouble";
import { requestCloseChats } from "../closeCards";
import { answerAsk, askOf, onAsks } from "./asks";
import { modelFor, pickModel, sayModels } from "./models";
import { modeFor, onModes, pickMode } from "./modes";
import { blockedFor, hearThread } from "./needs";
import { markColours } from "./markColours";
import { saidOf } from "./said";
import { outputsFor } from "./outputs";
import { notePlace } from "./place";
import { isNewChat, sayStarts } from "./starts";
import { joiningStore, noteGroupStart } from "../groupStarts";
import { fetchFile } from "@/engine/chatFiles";
import { draftsFor } from "./drafts";
import { createWishTaker, framedBrowserStore, framedGuardStore } from "./framedBrowserStore";

/** What the page says. */
type FromClient = { dpClient: true; hello?: true; route?: string; canvas?: string; back?: string; command?: unknown; earlier?: string; ready?: true; pressed?: boolean; layout?: { key: string; width: number }; folds?: unknown; setting?: unknown; sidebar?: unknown; around?: unknown; drawn?: unknown; veil?: unknown; terminal?: { threadId: string | null; open: boolean }; who?: unknown; browser?: unknown; guard?: unknown; asked?: unknown; mode?: unknown; model?: unknown; outputs?: unknown; output?: unknown; planAnswer?: unknown; chatRow?: unknown; newKinds?: unknown; newKind?: unknown; shortcut?: unknown; settings?: unknown; open?: unknown; at?: unknown; signIn?: unknown; close?: unknown; maySend?: unknown; startsIn?: unknown; draft?: unknown; newDrafts?: unknown; engine?: unknown; changesGone?: unknown };

/** Settings asked for in the page, opened here: the row's section, scrolled to the row. */
function openPageSetting(at: unknown) {
  const { page, row } = (typeof at === "object" && at !== null ? at : {}) as { page?: unknown; row?: unknown };
  const place = placeOfPageSetting(page, row);
  if ("plugins" in place) openLibrary("plugins");
  else void (place.row ? openSettingsAt(place.section, `[data-setting="${place.row}"]`) : openSettings(place.section));
}

/** The most messages one question of the page's may ask about, and the longest text read. */
const WHO_MOST = 200;
const WHO_LONGEST = 200_000;

/**
 * What dummyPlane handed of each message the page asks about (`who`: `{ id, text, saved }`, messages of a conversation read
 * back from a saved session, whose sender the engine does not know): "line", "note" or null, by id (`../../engine/together/handed.ts`).
 * The marks stay in the app: the page learns only the answer for the words it shows.
 *
 * `files`: a message read back from a saved session (`saved`) holds its files as lines of text. Answered with the words
 * without them, and the files or their names, as the canvas card reads them (`../../engine/together/attached.ts`). A file
 * is its id alone: the page asks the engine for it as for any other, which looks in its attachments folder only.
 */
export function handedMessage(who: unknown) {
  const marks: Record<string, Handed | null> = {};
  const files: Record<string, { text: string; files?: { type: "image" | "file"; id: string; name: string }[]; named?: NamedFile[] }> = {};
  for (const one of Array.isArray(who) ? who.slice(0, WHO_MOST) : []) {
    const { id, text, saved } = (one ?? {}) as { id?: unknown; text?: unknown; saved?: unknown };
    if (typeof id !== "string" || typeof text !== "string" || text.length > WHO_LONGEST) continue;
    const read = saved === true ? readAttached(text) : { text };
    // Marked by its words alone, as they were sent.
    marks[id] = handedAs(read.text);
    if (read.files) files[id] = { text: read.text, files: read.files.map((file) => ({ type: file.type, id: file.id, name: file.name })) };
    else if (read.named) files[id] = { text: read.text, named: read.named };
  }
  return { dp: "handed", marks, files } as const;
}

/** `at`: what the page stands on. The app's background, a picture, unless the page draws none (`./ground.ts`). */
export function themeMessage(at: PageAt = hasPicture() ? "picture" : "window") {
  const style = getComputedStyle(document.documentElement);
  // For the outputs drawn there in the app's own parts (`@/outputPage`): its palette, and the text colours the person chose.
  const own = document.documentElement.style;
  const chosen = Object.fromEntries(Array.from(own).filter((name) => /^--dp-(?:text|accent-ink|selection)/.test(name)).map((name) => [name, own.getPropertyValue(name)]));
  const token = (name: string) => style.getPropertyValue(name).trim();
  return { dp: "theme", scheme: currentTheme(), vars: { ...markColours(token), ...clientColours(token, at) }, look: { palette: currentPalette(), vars: chosen } } as const;
}

/**
 * The words a message another agent sent is shown with, as the app's own feed says them (`../SenderRow.tsx`): "sent a
 * message", "reported: done". A report's words hold `{status}` for its status's word.
 */
export function wordsMessage() {
  const t = messages(chatMessages).sender;
  const files = messages(chatMessages).files;
  const { names, does, later, then, failed, onPc, presetAsks } = messages(chatMessages).mode;
  const modes = { names, does, later, then: then("{now}", "{next}"), failed, onPc, presetAsks };
  const { runStopped, runNext, plainErrors } = messages(chatMessages);
  const known = errorWords();
  const errors = { ...known, notSignedIn: { ...known.notSignedIn, next: plainErrors.notSignedInView }, other: { title: runStopped, next: runNext } };
  const { ready, working, waiting, failed: broke } = messages(stateWords);
  return { dp: "words", modes, errors, states: { ready, working, waiting, failed: broke }, sender: { message: t.message, task: t.task, report: t.report("{status}"), status: { ...t.status }, app: t.app, claimed: t.claimed("{name}"), claimedApp: t.claimed(null), unchecked: t.unchecked, stopped: t.stopped, more: t.more, open: t.open, fold: t.fold, files: files.label, line: files.line("{name}") }, asks: { ...messages(chatMessages).askedInText }, closed: messages(chatMessages).client.closed, close: messages(chatMessages).client.close, finished: messages(chatMessages).client.finished("{count}"), archived: { ...messages(chatMessages).archived }, commands: { ...messages(engineMessages).resume.commands }, menu: chatMenuWords() } as const;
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

/** Whether what a chat waits on is a request of its own, which the page's own card shows. */
const asksInPage = (chat: ChatState, message: string | undefined) => {
  const line = waitingLine(chat);
  return line !== null && (message === undefined || message === line);
};

/** Every chat of every project, as the client's slot shows it: those of the canvases not read yet by their agents' rows. */
/** The chat's quiet lines: Full auto's, and the one about the conversation before this one. */
function quietLines(nodeId: string) {
  const line = earlierLine(terminalOf(nodesStore.getState().nodes[nodeId])?.engine?.earlier);
  // The page's row is the link whole: it says where it leads.
  const earlier = line && { ...line, text: `${line.text}. ${messages(engineMessages).resume.earlier}` };
  const lines = [...(earlier ? [earlier] : []), ...fullAutoLinesOf(nodeId)];
  return lines.length > 0 ? { fullAuto: lines.map(({ id, at, text }) => ({ id, at, text })) } : {};
}

export function agentsMessage() {
  const { isClosed } = nodesStore.getState();
  const nodes = knownNodes();
  const activities = agentActivityStore.getState().activities;
  const words = messages(stateWords);
  const { statuses } = terminalStatusStore.getState();
  // The project open here: a chat of another one says whose it is, on its row in the page's list.
  const open = screenProjectId();
  const otherProject = (workspaceId: string) => {
    const project = projectIdOf(workspaceId);
    return open !== null && project !== null && project !== open ? project : null;
  };
  const projectAway = (workspaceId: string) => {
    const project = otherProject(workspaceId);
    return project === null ? undefined : projectsStore.getState().projects.find(({ id }) => id === project)?.name;
  };
  const agents = Object.entries(nodes).flatMap(([nodeId, record]) => {
    const payload = terminalOf(record);
    if (!payload || !isEnginePayload(payload) || isClosed(nodeId) || !payload.engine) return [];
    const activity = activities[nodeId]?.activity ?? "idle";
    // The guard's questions: answered in dummyPlane alone, the client shows a way to its card instead (N6).
    const chat = chatStore.getState().chats[nodeId];
    const guarded = chat ? waitingOn(payload.engine.threadId, chat).approvals.flatMap((one) => (one.guarded ? [one.requestId] : [])) : [];
    const asks = askOf(nodeId);
    const mode = modeFor(nodeId, payload.engine);
    const blocked = blockedFor(nodeId, payload);
    const planAsk = planFor(nodeId, payload.engine);
    const noRestore = restoreBlockOf(payload.engine.threadId);
    const said = saidOf(statuses[nodeId], activities[nodeId], payload);
    return [
      {
        threadId: payload.engine.threadId,
        // Its state as its card says it, for its row in the page's list.
        ...(said ? { said } : {}),
        // What it is on, for its row in the page's list: a name alone says nothing of the work.
        ...(doingOf(payload) ? { doing: doingOf(payload) } : {}),
        ...(otherProject(record.workspaceId) === null ? {} : { away: true as const }),
        ...(guarded.length > 0 ? { guarded } : {}),
        // Its agents' marks, as the card draws them: two agents of one chat differ (`agentMarks`).
        ...(chat ? { marks: marksOf(chat.entries) } : {}),
        // What waits on the person in dummyPlane alone (the Library's question, a setup to approve, the Decider's ask), as the
        // card says. What the chat itself asks, an approval, a question or a secret, the page's own card asks: never twice.
        ...(activity === "waiting" && !(chat && asksInPage(chat, activities[nodeId]?.message)) ? { waiting: activities[nodeId]?.message ?? words.waiting } : {}),
        // How far it goes without asking, as its card says it.
        ...(mode ? { mode } : {}),
        // What it runs on, as its card's two buttons say it.
        model: modelFor(nodeId, payload.engine),
        // The question its last reply ends on, as the card asks it.
        ...(asks ? { asks } : {}),
        // Its plan is ready, which the person takes or changes: the page shows the plan itself.
        ...(textQuestionsStore.getState().asks[nodeId]?.plan ? { plan: true as const } : {}),
        // And the card that answers it, as the chat card draws it (`./plans.ts`).
        ...(planAsk ? { planAsk } : {}),
        // The rows of its menu that the app runs, and why one is greyed (`./chatMenu.ts`).
        menu: chatMenuOf(nodeId, payload.engine.threadId),
        // Its files cannot be put back, and why (`@/engine/restoreBlock`): the page's question offers it not.
        ...(noRestore ? { noRestore: noRestore === "shared" ? messages(chatMessages).back.shared : "" } : {}),
        // What it reported it is blocked on, as its card says it.
        ...(blocked ? { blocked } : {}),
        // Full auto's quiet lines, from the app alone (`@/agents/fullAutoLines`): the page shows them where they happened.
        ...quietLines(nodeId),
      },
    ];
  });
  // Chats switched to terminal view: their own thread is read only here while the terminal goes on (`@/engine/chatAside`).
  const aside = Object.entries(nodes).flatMap(([nodeId, record]) => {
    const payload = terminalOf(record);
    const threadId = payload?.chatAside?.threadId;
    if (!payload || !threadId || isClosed(nodeId)) return [];
    return [
      {
        threadId,
        readOnly: messages(engineMessages).terminal.why.inTerminal,
        // The way back, as the own Chat view gives it (`../InTerminalView.tsx`): why not now, when it cannot.
        back: { label: messages(engineMessages).terminal.backToChat, why: whyNotConvertible(nodeId) ?? null },
      },
    ];
  });
  // Plain terminal agents: their imported threads are read only (`@/engine/terminalImports`).
  const terminals = Object.entries(nodes).flatMap(([nodeId, record]) => {
    const payload = sessionOf(record);
    if (!payload?.sessionId || isEnginePayload(payload) || isClosed(nodeId)) return [];
    return [
      {
        session: payload.sessionId,
        readOnly: messages(engineMessages).clientGate.inTerminal,
      },
    ];
  });
  // What the client's list shows: the chats that have a card, of every project, read as the own list reads its own project's (`../list/canvasChats.ts`).
  const { cards, unlaunched } = cardsOfChats(nodes, isClosed, everyWorkspace());
  // A card whose thread the engine does not have yet is not one the list could load; one on its way into its group would show outside it first (`../groupStarts.ts`).
  const joining = joiningStore.getState().threads;
  const listed = Object.keys(cards).filter((threadId) => !unlaunched.has(threadId) && !joining.has(threadId));
  // Who spawned whom: each family lists as its tree in its group (t3/families.ts).
  const parents = Object.fromEntries(Object.entries(cards).flatMap(([threadId, card]) => (card.parent ? [[threadId, card.parent]] : [])));
  // What is no chat: the terminal agents and the Fleets, listed under the chats' own rules (t3/agentRows.ts).
  const others = otherAgents(nodes, isClosed, everyWorkspace(), statuses, activities, projectAway);
  // The open project's folder: an unsent new chat has no card, and says its project by its folder alone.
  return { dp: "agents", agents: [...agents, ...aside], terminals, listed, parents, others, otherWords: messages(chatMessages).otherAgents, open: projectPathOf(open) } as const;
}

/** `{ threadId, text }`: a command of the app's typed in the page's field of that chat. */
export function typedInPage(said: unknown) {
  const { threadId, text } = (said ?? {}) as { threadId?: unknown; text?: unknown };
  const nodeId = typeof threadId === "string" ? nodeOfThread(threadId) : undefined;
  const command = typeof text === "string" ? appCommand(text) : null;
  if (nodeId && command) runAppCommand(nodeId, command);
}

/** A chat in terminal view goes back to chat view from the client's slot, as from the own Chat view's banner. */
export async function goBack(threadId: string) {
  if (!asideNodeOf(threadId)) await readCardsOf([threadId]).catch((error: unknown) => console.warn("a project could not be read", error));
  const nodeId = asideNodeOf(threadId);
  if (!nodeId) return;
  const name = nodeNameOf(nodesStore.getState().nodes[nodeId]) ?? "";
  const done = await continueAsChat(nodeId).catch((error: unknown) => ({ ok: false as const, why: String(error), card: undefined }));
  if (!done.ok) toastError(messages(engineMessages).terminal.failedBack(name), { error: done.why, ...offerCard(done.card) });
}

/**
 * Whether a message to a chat may go now (`{ threadId, ask }`), as the gate will judge it, its question to the person included.
 * The page asks before it declines what the chat waits on: a message refused after that would have stopped the work for nothing.
 */
export async function maySend(said: unknown) {
  const { threadId, ask } = (said ?? {}) as { threadId?: unknown; ask?: unknown };
  if (typeof threadId !== "string" || typeof ask !== "number") return null;
  const answer = await judge({ id: 0, tag: "orchestration.dispatchCommand", command: "message.dispatch", threadId, about: "send", payload: { threadId } }).catch((error: unknown) => {
    console.warn("a message could not be judged ahead", error);
    return { kind: "refuse" as const, words: messages(engineMessages).clientGate.unknown };
  });
  return { dp: "maySend", ask, why: answer.kind === "refuse" ? answer.words : null } as const;
}

/**
 * The card of a chat the canvas closed, placed again when the client opens it (its search still finds it, marked
 * Closed): the canvas and the Chat view show the same agents. It goes on a canvas of
 * its own project, on screen or not; a chat of another project that has its card is only read. An archived one is read as it is: its card comes back once it is taken out (`@/engine/archivedCards`). Only a chat of the engine's list: never a sub-agent of
 * The page's own (seen inside its parent), nor a terminal's imported conversation. `show`: the app's own Chat view goes to it.
 */
export async function bringBack(threadId: string, show = true) {
  const chat = chatChanges.view()[threadId];
  if (!chat || chat.inside || chat.archivedAt || threadId.startsWith("import:") || asideNodeOf(threadId)) return;
  try {
    // A folder no project has any more (a worktree removed since): the canvas on screen takes the card, as it always did.
    const here = screenTabId();
    const card = await placeCard(threadId, () => (here ? { workspaceId: here, center: centerOf(here) } : null));
    if (card && show) followChat(card.nodeId);
  } catch (error) {
    toastError(messages(chatListMessages).openFailed, { error });
  }
}

/** The node of the chat on thread `threadId`, if it has a card. */
export const nodeOfThread = (threadId: string) =>
  Object.entries(nodesStore.getState().nodes).find(([id, record]) => !nodesStore.getState().isClosed(id) && terminalOf(record)?.engine?.threadId === threadId)?.[0];

/**
 * Whether the page's right panel shows the app's own browser (Windows, its switch on) in place of the page's, and the words
 * the gate refuses the page's tab with once that browser took it (`@/engine/clientGate.ts`): the page then shows its panel.
 */
export const browserMessage = () => ({ dp: "browser", native: backendStore.getState().native === true, opened: messages(engineMessages).clientGate.browserNative });

/** The thread a path of the client names (`/<environmentId>/<threadId>`). */
export function threadOfPath(path: string, environmentId: string): string | undefined {
  const [env, thread, ...rest] = path.split("/").filter(Boolean).map(decodeURIComponent);
  return env === environmentId && thread && rest.length === 0 ? thread : undefined;
}

export const pathOfThread = (environmentId: string, threadId: string) => `/${encodeURIComponent(environmentId)}/${encodeURIComponent(threadId)}`;

/**
 * The thread on the page's screen, as its route says it: null on a page of no thread (a new chat, the settings), undefined
 * before the first word. Only ever compared with the threads the app knows.
 */
export const pageThreadStore = createStore<{ threadId: string | null | undefined }>()(() => ({ threadId: undefined }));

/** The node of the thread on the page's screen: its card, its terminal while in terminal view, or an imported one's. */
export function nodeOnPage(threadId: string | null | undefined): string | null {
  if (!threadId) return null;
  return nodeOfThread(threadId) ?? asideNodeOf(threadId) ?? terminalOfImport(threadId) ?? null;
}

let frame: { window: Window; origin: string; environmentId: string } | null = null;

/** How long the frame waits for the page to say its screen is drawn before it shows it all the same. */
const DRAWN_LATEST = 4000;

/** Whether the page is tied to the app and drawn: it has the app's colours and words, and is shown from then on. */
export const clientTiedStore = createStore<{ tied: boolean }>()(() => ({ tied: false }));

/** One of dummyPlane's own controls in the page's header was pressed (`./Around.tsx` says what they are). */
/** `showNotes` is the app's own: a quick note made from the chat's menu opens the panel, and never shuts it. */
export type AroundPress = "notes" | "steps" | "board" | "edit" | "canvas" | "waiting" | "showNotes";
const AROUND: readonly AroundPress[] = ["notes", "steps", "board", "edit", "canvas", "waiting"];
let aroundPressed: ((what: AroundPress) => void) | null = null;
export function onAroundPress(heard: (what: AroundPress) => void): () => void {
  aroundPressed = heard;
  return () => {
    if (aroundPressed === heard) aroundPressed = null;
  };
}

/** Sends to the client, once its page is there. */
export function tellClient(message: object) {
  frame?.window.postMessage(message, frame.origin);
}

/** The keyboard goes to the page's message field. */
export function focusClientField() {
  frame?.window.focus();
  tellClient({ dp: "focus" });
}

/** The file or the turn's changes asked for from a card go to the page (`./files.ts`): at once, or as it comes. */
function sendAsked() {
  const what = frame && takeAsked();
  if (what) tellClient({ dp: "path" in what ? "file" : "changes", environmentId: frame!.environmentId, ...what });
}

/** Whether the dock under the page is open: the page's toggle shows what this says, whoever opened or closed it. */
const dockMessage = () => ({ dp: "dock", open: dockStore.getState().open }) as const;

/** The page's terminal toggle opens dummyPlane's own dock under the page: the engine's terminal is not served. */
function followDrawer({ threadId, open }: { threadId: string | null; open: boolean }) {
  if (open === dockStore.getState().open) return;
  if (!open) return dockStore.setState({ open: false });
  const nodeId = threadId ? nodeOfThread(threadId) : undefined;
  const { nodes, isClosed } = nodesStore.getState();
  const folder = nodeId ? terminalOf(nodes[nodeId])?.cwd : undefined;
  if (!nodeId || !folder) return;
  toggleDock(nodeId, terminalsIn(folder, { nodes, isClosed, workspaces: workspacesBeside(nodes[nodeId].workspaceId) }).length === 0);
}

/** The sections of Settings the page may lead to (`t3/shown.ts` PLACES); its plugins are the Library's. */
const PLACES: readonly SettingsSectionId[] = ["agents", "themes", "worktrees", "web-access"];

/** An MCP server's Sign in in a chat: Claude signs in to its servers in its own terminal, one press away on the card. */
export function signInOnCard(threadId: unknown) {
  const nodeId = typeof threadId === "string" ? nodeOfThread(threadId) : undefined;
  if (!nodeId) return;
  showOnCanvas(nodeId);
  const { title, next } = messages(chatMessages).client.signIn;
  toast(title, { description: next, icon: createElement(SquareTerminal, { className: "size-4", "aria-hidden": true }) });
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
  // The built-in browser over the page's right panel (`./framedBrowserStore.ts`): the thread the frame shows, and the page's wishes.
  let onScreen: string | undefined;
  const look = () => {
    const { width, height } = iframe.getBoundingClientRect();
    return { frame: { width, height }, onScreen };
  };
  const wishes = createWishTaker(look);
  // And its room for the guard's card: where, and nothing of what is asked or pressed (`./FramedGuard.tsx`).
  const guardWishes = createWishTaker(look, framedGuardStore);
  let late: ReturnType<typeof setTimeout> | undefined;
  // The outputs its threads show (`./outputs.ts`).
  const outputs = outputsFor(tellClient, nodeOnPage);
  // What is written in its field and not sent, one with the cards' (`./drafts.ts`).
  const drafts = draftsFor(
    (message) => tellClient({ ...message, environmentId }),
    async (file) => new File([await fetchFile({ id: file.uploadedId ?? "", name: file.name, mimeType: file.mimeType })], file.name, { type: file.mimeType }),
  );
  let starts: ReturnType<typeof sayStarts> | undefined;
  /** The list its model button opens, told as it changes (`./models.ts`). */
  let endModels: (() => void) | undefined;
  // The background the page draws, as the app does round it (`./ground.ts`).
  const ground = groundFor(iframe, tellClient);
  let grounded: Promise<void> = Promise.resolve();
  // Its notices stand above the app's own (`./toasts.ts`).
  const toasts = tellToasts(iframe, tellClient);
  const onMessage = (event: MessageEvent<FromClient>) => {
    if (event.source !== iframe.contentWindow || event.origin !== origin || !event.data?.dpClient) return;
    const message = event.data;
    if (typeof message.pressed === "boolean") pressed = message.pressed;
    // The groups folded in the page's list now: kept as its widths are.
    const folds = message.folds === undefined ? null : readFolds(message.folds);
    if (folds) keepFolds(folds);
    // Its sidebar hidden, or shown again: kept as well.
    const sidebar = readSidebar(message.sidebar);
    if (sidebar !== null) keepSidebar(sidebar);
    // One of its own settings saved: kept for the next page (`./pageSettings.ts`).
    if (message.setting !== undefined) keepSetting(message.setting);
    const pressedAround = AROUND.find((what) => what === message.around);
    if (pressedAround) aroundPressed?.(pressedAround);
    // A column of the page's the person resized: its width is kept here, for the next page (`./layout.ts`).
    if (message.layout && isWidthKey(message.layout.key) && readWidth(message.layout.width) !== null) {
      setSplit(splitKeyOf(message.layout.key), readWidth(message.layout.width));
      for (const old of panelWidthsToDrop(splitStore.getState().sizes)) setSplit(old, null);
    }
    // The page learns the app's origin from this answer: the browser stamps it, and the page checks it against the
    // origins the proxy wrote into it (`t3/bridge.ts`). Sent to the proxy's origin alone.
    if (message.hello) iframe.contentWindow?.postMessage({ dp: "hello" }, origin);
    if (message.ready) {
      frame = { window: iframe.contentWindow!, origin, environmentId };
      tellClient(themeMessage());
      grounded = ground.ready();
      toasts.ready();
      tellClient(wordsMessage());
      tellClient(copyMessage());
      // Its settings as they are now: one may have changed since its address was written (`@/settings/chatSettings`).
      tellClient({ dp: "settings", values: pageValues() });
      tellClient(agentsMessage());
      tellClient(dockMessage());
      tellClient(browserMessage());
      // What a new chat of each project starts in, for its new chat screen.
      starts?.end();
      starts = sayStarts(tellClient);
      endModels?.();
      endModels = sayModels(tellClient, sendAgents);
      drafts.ready();
      sendAsked();
      for (const dp of takePageAsks()) tellClient({ dp });
      // Shown once its own screen is drawn (`drawn`); a page that never says so shows all the same.
      late = setTimeout(() => clientTiedStore.setState({ tied: frame !== null }), DRAWN_LATEST);
    }
    // The page's shell is in the page, in the app's colours and on its background: a frame later it is what the person sees.
    if (message.drawn === true) void grounded.then(() => frame && requestAnimationFrame(() => clientTiedStore.setState({ tied: frame !== null })));
    const veils = readVeils(message.veil);
    if (veils !== null) chatVeilStore.setState({ veils });
    if (message.browser !== undefined) wishes.take(message.browser);
    if (message.guard !== undefined) guardWishes.take(message.guard);
    if (message.changesGone === true) sayChangesGone();
    if (typeof message.route === "string") {
      notePlace(message.route);
      chatViewStore.setState({ path: message.route });
      // A new chat's screen: what it starts on, as the person's settings are now.
      if (isNewChat(message.route)) starts?.again();
      onScreen = threadOfPath(message.route, environmentId);
      if (framedBrowserStore.getState().wish?.threadId !== onScreen) framedBrowserStore.setState({ wish: null });
      if (framedGuardStore.getState().wish?.threadId !== onScreen) framedGuardStore.setState({ wish: null });
      const nodeId = (() => {
        const thread = threadOfPath(message.route, environmentId);
        return thread ? nodeOfThread(thread) : undefined;
      })();
      // The view's chat follows the client's, without a navigation back to it.
      if (nodeId && chatViewStore.getState().nodeId !== nodeId) followChat(nodeId);
      // A chat whose card was closed, opened from the client's search: its card comes back to the canvas.
      const thread = threadOfPath(message.route, environmentId);
      pageThreadStore.setState({ threadId: thread ?? null });
      if (thread && nodeId) hearThread(thread);
      else if (thread) {
        void bringBack(thread).then(() => {
          hearThread(thread);
          drafts.show(thread);
        });
      }
    }
    if (message.terminal && typeof message.terminal.open === "boolean") followDrawer(message.terminal);
    if (typeof message.back === "string") void goBack(message.back);
    // A command typed in the page that is the app's to open (`@/engine/appCommands`), and its way to an earlier conversation.
    if (message.command !== undefined) typedInPage(message.command);
    if (typeof message.earlier === "string") void openEarlier(message.earlier);
    if (message.who !== undefined) tellClient(handedMessage(message.who));
    if (message.draft !== undefined) drafts.took(message.draft);
    if (message.newDrafts !== undefined) drafts.newDrafts(message.newDrafts);
    if (message.shortcut !== undefined) pressFromPage(message.shortcut, iframe);
    if (message.outputs !== undefined) outputs.asked(message.outputs);
    if (message.output !== undefined) outputs.pressed(message.output);
    const place = PLACES.find((one) => one === message.settings);
    if (place) void openSettings(place);
    else if (message.settings === "plugins") openLibrary("plugins");
    // The Chat view has no Usage of its own in this window: its shortcut and its links lead to the one there is.
    if (message.open === "usage") openUsage();
    // Whatever led the page to its settings: dummyPlane's own, on the row asked for (`@/settings/pageRows`).
    if (message.open === "settings") openPageSetting(message.at);
    if (message.engine === "retry") retryEngine();
    if (message.signIn !== undefined) signInOnCard(message.signIn);
    if (message.close !== undefined) requestCloseChats(message.close).catch((error: unknown) => toastError(messages(chatMessages).client.closeFailed, { error }));
    if (message.maySend !== undefined) void maySend(message.maySend).then((said) => said && tellClient(said));
    // The group a new chat is started in, told just before its launch, which waits for this answer.
    const startsIn = message.startsIn === undefined ? null : noteGroupStart(message.startsIn);
    if (startsIn) tellClient({ dp: "startsIn", threadId: startsIn });
    if (message.mode !== undefined) void pickMode(message.mode, false).then((answer) => answer && tellClient(answer));
    if (message.model !== undefined) void pickModel(message.model).then((answer) => answer && tellClient(answer));
    if (message.asked !== undefined) void answerAsk(message.asked, nodeOfThread).then((not) => not && tellClient(not));
    if (message.planAnswer !== undefined) void answerPlan(message.planAnswer, nodeOfThread).then((not) => not && tellClient(not));
    if (message.chatRow !== undefined) void runChatRow(message.chatRow, nodeOfThread, () => aroundPressed?.("showNotes"));
    if (message.newKinds === true) void newKinds().then((kinds) => tellClient({ dp: "newKinds", kinds }));
    if (message.newKind !== undefined) void startKind(message.newKind);
    if (typeof message.canvas === "string") {
      // A thread, or the node of an agent that has none (`others`).
      const nodeId = nodeOfThread(message.canvas) ?? asideNodeOf(message.canvas) ?? terminalOfImport(message.canvas) ?? (knownNode(message.canvas) ? message.canvas : undefined);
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
  let themeQueued = 0;
  const sayTheme = () => {
    themeQueued ||= requestAnimationFrame(() => {
      themeQueued = 0;
      tellClient(themeMessage());
    });
  };
  const unsubscribe = [
    nodesStore.subscribe(sendAgents),
    workspacesStore.subscribe((state, before) => (state.workspaces !== before.workspaces || state.held !== before.held || state.projectId !== before.projectId) && sendAgents()),
    projectsStore.subscribe((state, before) => state.projects !== before.projects && sendAgents()),
    canvasAgentsStore.subscribe(sendAgents),
    joiningStore.subscribe(sendAgents),
    agentActivityStore.subscribe(sendAgents),
    onAsked(sendAsked),
    // A chat made or archived anywhere may close a chat's files to being put back.
    chatChanges.subscribe(sendAgents),
    terminalStatusStore.subscribe(sendAgents),
    dockStore.subscribe((state, before) => state.open !== before.open && tellClient(dockMessage())),
    fullAutoLinesStore.subscribe(sendAgents),
    onAsks(sendAgents),
    onModes(sendAgents),
    themeStore.subscribe(() => {
      sayTheme();
      // The marks of the agents that are no chat are drawn for the theme.
      sendAgents();
    }),
    // The background and its sliders move the inks too (theme/glass.ts lifts them over a picture).
    groundStore.subscribe(sayTheme),
    backendStore.subscribe((state, before) => state.native !== before.native && tellClient(browserMessage())),
    selectCopyStore.subscribe(() => tellClient(copyMessage())),
    // A setting changed in dummyPlane's Settings (`@/settings/chatSettings`).
    onChatSettingSet((values) => tellClient({ dp: "settings", values })),
    // Asked while the page stands ready (`./pageAsks`); else it goes with `ready`.
    pageAsksStore.subscribe(() => {
      if (frame) for (const dp of takePageAsks()) tellClient({ dp });
    }),
  ];
  return () => {
    window.removeEventListener("message", onMessage);
    window.removeEventListener("pointerup", onRelease, true);
    for (const off of unsubscribe) off();
    starts?.end();
    endModels?.();
    drafts.stop();
    frame = null;
    clearTimeout(late);
    clientTiedStore.setState({ tied: false });
    cancelAnimationFrame(themeQueued);
    ground.stop();
    toasts.stop();
    chatVeilStore.setState({ veils: 0 });
    wishes.stop();
    guardWishes.stop();
    outputs.stop();
    framedBrowserStore.setState({ wish: null });
    framedGuardStore.setState({ wish: null });
    pageThreadStore.setState({ threadId: undefined });
  };
}
