// dummyPlane's side inside the Chat view's client (built in by t3/vite.config.ts as /@dp-bridge; no upstream module is
// touched). It talks with the app that frames the page, by postMessage, with that page's origin alone:
// - the app opens a thread (`open`), gives its look (`theme`: CSS variables over the page's own) and its words (`words`), and says what a
//   chat's thread must tell the person (`agents`: what it waits on, why it is read only), which the slot in it shows;
// - its background, when it is a picture, comes with its look (`ground`: `./ground.ts`), and stands under the page;
// - the page tells the app the thread on screen (`route`), asks for a chat's card (`canvas`) and for dummyPlane's
//   terminal dock (`terminal`: the page's own terminal is not served), which says back whether it is open (`dock`);
// - a drag that began in the page (its sidebar's edge) and is let go over the app, outside the frame, is ended by the
//   page when the app says where it saw the release (`pressed` to the app, `release` back: `./pressRelease.ts`);
// - the widths of the page's columns, and the groups folded in its list, are kept by the app, not by this page's storage (new at every start): the page is
//   opened with them (`#dp-layout=…`) and says each it saves (`layout`: `./columns.ts`).
// In a browser of the person's (web access) no app frames the page: it hears the same messages from its own server and
// asks there (`./remote.ts`). What only a window beside it could do (a card shown, a terminal, a width kept) is not said.

// First: over plain HTTP, the Wi-Fi's, the page has no ids of its own.
import "../src/lib/randomUuid";
// @ts-expect-error resolved by t3/vite.config.ts: the app's own reader (src/engine/together/sender.ts), or a stub.
import { agentMark, whoSent as readWho } from "dp:sender";
// @ts-expect-error resolved by t3/vite.config.ts: the app's own reading of a chat's errors (src/engine/errorKinds.ts).
import { errorKind as readKind, sameWords as readSame } from "dp:errors";
import "./cohesive.css";
import "@fontsource-variable/jetbrains-mono";
import "./framed.css";
import "./parts.css";
import { errorsOf, type ErrorWords } from "./errors";
import { appOrigins, parentOriginOf } from "./handshake";
import { pageDock, type DockState } from "./dock";
import { familyUnder, inFamilyOrder } from "./families";
import { gripKey } from "./grips";
import { holdGround, type GroundMessage } from "./ground";
import { drawAgentRows, rowsFound, type OtherRow, type OtherWords } from "./agentRows";
import { closedChats, isListed, offCanvas, sameListed, unloadedListed, type Listed } from "./listed";
import { closingDoors } from "./closing";
import { arranged, type ChatMenu, type MenuRow } from "./chatMenu";
import { groupStarts } from "./groupStart";
import { keepColumns, takeSettings } from "./columns";
import { forwardShortcuts } from "./keys";
import { isTakenFromPage, type PageBinding } from "../src/commands/pageShortcuts";
import { installPageZoomGuard } from "../src/app/pageZoom";
import { installNativeMenuRule } from "../src/lib/nativeMenu";
import { pageDrafts, type Page } from "./drafts";
import { holdPress } from "./pressRelease";
import { keepStrayFiles } from "./strayFiles";
import { connectRemote, inAppWindow, isRemote } from "./remote";
import { holdScheme } from "./scheme";
import { offerWholeApp } from "./wholeApp";
import { panelAsks } from "./panelAsks";
import { watchSlot } from "./panelSlot";
import { focusField } from "./focusField";
import { holdRoom } from "./headerRoom";
import { watchNotices } from "./noticePlace";
import { restOf, type Finishable } from "./finished";
import { dotOf, inkOf, markOf, needsYou, nowKey, rowStatus, standOf, STATE_WORDS, statusNow, stillFailed, waitsHeard, type Stand, type StateWords } from "./needsYou";
import { watchSelectCopy } from "../src/lib/selectCopy";
import { watchVeil } from "./veil";
import { browserHere, browserWhy, ON_PC, tookByApp } from "./browserHere";
import { errorOver } from "./errorOver";
import { positionsKept, tabStorage } from "./place";
import { draftMode, heldTo, newModeIn, optionsUpTo } from "./newMode";
import { readModels, type ModelChange, type ModelNow, type Models } from "./model";
import { asStarted, newModels } from "./newModel";
import { linkedByNumber, sentByNumber, shownByNumber, type NumberedMessage } from "../src/engine/pictureNumbers";
import { chatPlaces } from "../src/engine/manage/workPlace";
import { asker, chatModeNamed, modeShown, type ModeNow, type ModeShown, type ModeWords } from "./mode";
import { outputsOf, type Row as TurnRow } from "./outputs";
import type { OutputLook, OutputState } from "../src/outputPage/shown";
import { APP_COMMANDS, appCommand } from "../src/engine/appCommandText";
import { linesOf, threadOfPath, withFullAutoRows, type FullAutoLine } from "./fullAuto";
import { commandHidden, pageHidden, PLACES, placeOf, settingHidden, type Place } from "./shown";
import { appPageOf, settingAsked } from "./inApp";

type Read =
  | { from: "agent"; what: "message" | "task"; name: string; text: string }
  | { from: "agent"; what: "report"; name: string; status: string; text: string }
  | { from: "app"; text: string }
  | { from: "claimed"; name: string | null; text: string }
  | null;
type Handed = "line" | "note";
/**
 * Who sent it and what it is, in the app's words (`label`: "Joker · reported: done", "From dummyPlane", "says it is from
 * Joker"). `claimed`: read back from a saved session, it opens as dummyPlane's lines do, and nothing marks it so.
 */
type Sender = { from: "agent" | "app" | "claimed"; name?: string; what: string; label: string; text: string } | null;
/** As src/engine/together/sender.ts `Who`, labelled. */
type Who = { sender: Sender; note: string | null; text: string; attachments?: Saved["attachments"]; named?: NamedFile[] };
type Words = { message: string; task: string; report: string; status: Record<string, string>; app: string; claimed: string; claimedApp: string; unchecked: string; stopped: string; more: string; open: string; fold: string; files: string; line: string };
/** A file a saved session only names, with the line that does. */
type NamedFile = { name: string; line: string };
/** The words and files the app read in a saved session's message (`handedMessage`, src/chat/client/bridge.ts). */
type FromSaved = { text: string; files?: { type: "image" | "file"; id: string; name: string }[]; named?: NamedFile[] };
/**
 * The same, its files as the page draws a message's own (`ChatAttachment`): asked of the engine by their ids. The line says no
 * type but "image" or "file", and the page must have one to open a file: the plainest, its name says the rest.
 */
type Saved = { text: string; attachments?: { type: "image" | "file"; id: string; name: string; mimeType: string; sizeBytes: number }[]; named?: NamedFile[] };
/** What the page reads of a message of the page's (`OrchestrationMessage`). */
type Message = { id: string; text: string; createdBy?: string; creationSource?: string };

/** `key`: the reply that asks. `yesOrNo`: Yes or No answers it whole. */
type Ask = { key: string; part: string; yesOrNo: boolean };
type Blocked = { title: string; what: string; note: string; write: string };
type AskWords = { title: string; yes: string; no: string; write: string; aside: string };
/** As src/chat/client/plans.ts `PlanAsk`. */
type PlanAsk = { key: string; title: string; how: string; write: string; sending: string; go: { mode: string; label: string; hint?: string }[] };

type Agent = {
  threadId: string;
  waiting?: string;
  /** Why the thread is read only: an agent in terminal view writes its conversation. */
  readOnly?: string;
  /** A chat in terminal view: the way back to chat view, and why not now when it cannot. */
  back?: { label: string; why: string | null };
  /** The requests that are dummyPlane's guard's questions: answered in dummyPlane alone (the gate refuses them here). */
  guarded?: string[];
  /** How far it goes without asking (src/chat/client/modes.ts). */
  mode?: ModeNow;
  /** What it runs on, as its card says it (src/chat/client/models.ts). */
  model?: ModelNow;
  /** The question its last reply ends on (src/chat/client/asks.ts): asked over the field, as on its card. */
  asks?: Ask;
  /** What it reported it is blocked on, in its card's words (src/chat/client/needs.ts). */
  blocked?: Blocked;
  /** Its plan is ready, which the person takes or changes. */
  plan?: true;
  /** The card that answers it, as the chat card draws it (src/chat/client/plans.ts). */
  planAsk?: PlanAsk;
  /** Full auto's quiet lines (`./fullAuto.ts`): from the app alone. */
  fullAuto?: FullAutoLine[];
  /** What it is on, in its card's words (its step under way, else its task): the third line of its row in the list. */
  doing?: string;
  /** Its state as its card says it (src/chat/client/said.ts): none for a chat of a canvas the app has not read. */
  said?: Stand;
  /** It is of another project than the one open in dummyPlane: its row says whose. */
  away?: true;
  /** Why its files cannot be put back (src/engine/restoreBlock.ts); "" while that is not known. */
  noRestore?: string;
  /** Its menu's rows that the app runs, and why one is greyed (src/chat/client/chatMenu.ts). */
  menu?: ChatMenu;
  /** Its agents' marks, as the card draws them (src/engine/together/sender.ts `agentMarks`). */
  marks?: Record<string, { initial: string; tint: string }>;
};
/** An agent in terminal view: its conversation's imported thread (`import:<instance>:<session>`) is read only. */
type Terminal = Omit<Agent, "threadId" | "waiting" | "readOnly" | "back" | "guarded" | "asks" | "blocked"> & { session: string; readOnly: string };
/**
 * What the canvas shows around the agent of the thread on screen, for the page's own header (the PanelLayoutControls.tsx
 * patch): where its work stands, its notes and its boards, which of them the app's panel beside the page shows, and
 * another agent that waits for the person. The words are the app's.
 */
type Around = {
  threadId: string | null;
  steps?: { label: string; meta: string };
  notes?: { label: string; count: number };
  board?: { label: string; count: number };
  edit?: { label: string };
  open?: "notes" | "steps" | "board" | "edit" | null;
  waiting?: { label: string; hint: string };
  canvas?: string;
  /** The name of the "…" that holds all but who waits. */
  more?: string;
};
type FromApp =
  | { dp: "open"; path: string }
  | { dp: "theme"; scheme: "dark" | "light"; vars: Record<string, string>; look?: Omit<OutputLook, "scheme"> }
  | GroundMessage
  | { dp: "toasts"; reach: number }
  | { dp: "settings"; values: unknown }
  | { dp: "sidebarRows" }
  | { dp: "licences" }
  | { dp: "outputs"; items: Record<string, string | null>; unread?: string[]; outputs: Record<string, OutputState> }
  | { dp: "outputImage"; ask: number; frame?: ArrayBuffer | number[]; refused?: string }
  | { dp: "agents"; agents: Agent[]; terminals?: Terminal[]; listed?: string[]; parents?: Record<string, string>; others?: OtherRow[]; otherWords?: OtherWords; open?: string }
  | { dp: "focus" }
  | { dp: "file"; environmentId: string; threadId: string; path: string; line?: number }
  | { dp: "changes"; environmentId: string; threadId: string; runId: string }
  | { dp: "sidebar" }
  | { dp: "around"; around: Around | null }
  | { dp: "dock"; open: boolean }
  | { dp: "engine"; said: boolean; back?: true }
  | { dp: "release"; x: number; y: number }
  | { dp: "words"; sender: Words; asks?: AskWords; modes?: ModeWords; errors?: ErrorWords; states?: StateWords; closed?: string; close?: string; finished?: string; menu?: Record<string, string>; archived?: { word: string; takeOut: string; failed: string } }
  | { dp: "maySend"; ask: number; why: string | null }
  | { dp: "startsIn"; threadId: string }
  | { dp: "starts"; modes: Record<string, string>; models?: Record<string, unknown> }
  | { dp: "modeAnswer"; ask: number; why: string | null }
  | { dp: "models"; models: unknown }
  | { dp: "modelAnswer"; ask: number; why: string | null; now?: ModelNow }
  | { dp: "notSent"; threadId: string; key: string; why: string }
  | { dp: "handed"; marks: Record<string, Handed | null>; files?: Record<string, FromSaved> }
  | { dp: "browser"; native: boolean; onPc?: boolean; opened?: string }
  | { dp: "guardCard"; threadId: string; height: number; shown: boolean }
  | { dp: "copySelect"; on: boolean; word?: string }
  | { dp: "draft"; threadId: string; environmentId: string }
  | { dp: "newDrafts"; environmentId: string; drafts: unknown };

// Who frames the page: only the app may (the proxy's frame-ancestors). Its origin is learned from its answer to the
// page's hello, checked against the origins the proxy wrote into the page (`./handshake.ts`), never from the referrer.
const allowed = appOrigins(document);
/** Null until the app answered the hello. */
let parentOrigin: string | null = null;

const agents = new Map<string, Agent>();
const terminals = new Map<string, Terminal>();
const listeners = new Set<() => void>();
const waits = waitsHeard();
let words: Words = { message: "sent a message", task: "gave this task", report: "reported: {status}", status: {}, app: "From dummyPlane", claimed: "says it is from {name}", claimedApp: "says it is from dummyPlane", unchecked: "", stopped: "dummyPlane stopped this turn", more: "Show what it says", open: "Open", fold: "Fold", files: "Attached files", line: "{name}" };
/** What dummyPlane handed of a message's words, by message id, as the app answered (`handedMessage`, src/chat/client/bridge.ts). */
const marks = new Map<string, Handed | null>();
/** The files of messages read back from a saved session, by message id: the same objects at every draw. */
const savedFiles = new Map<string, Saved>();
/** Messages to ask the app about, sent together at the end of the render. */
const asking = new Map<string, { text: string; saved: boolean }>();
let version = 0;
let around: Around | null = null;
/** What the app says of each of its commands. */
let commandWords: Record<string, string> = {};
let stateWords: StateWords = STATE_WORDS;
let closedWord = "Closed";
/** How far down the app's own notices reach over the page (`./noticePlace.ts`). */
let toastsReach = 0;
let closeWord = "Close";
/** The names of the page's own menu rows, as a card says them (`./chatMenu.ts`). */
let menuWords: Record<string, string> | undefined;
/** Who waits for the app's list of the kinds of new chat. */
let kindsHeard: ((kinds: unknown[]) => void) | undefined;
/** A new chat of a worktree the app made: the page's project, the branch and the folder. */
type NewChatIn = { projectId: string; branch: string; worktreePath: string };
let newChatIn: ((at: NewChatIn) => void) | undefined;
/** `{count}`: how many finished sub-agents of a family stand under the line (`./finished.ts`). */
let finishedWords = "{count} finished";
let archivedWords = { word: "Archived", takeOut: "Restore from the archive", failed: "The chat was not restored from the archive" };
let askWords: AskWords = { title: "Asks you", yes: "Yes", no: "No", write: "Write an answer", aside: "No answer needed" };
let modeWords: ModeWords | null = null;
/** What a new chat of each project starts in (src/chat/client/starts.ts): null until the app said. */
let starts: Record<string, string> | null = null;
/** A sent message with its pictures by number, the same object at every draw: one the engine said does not change. */
const numbered = new WeakMap<object, ReturnType<typeof shownByNumber>>();
/** The model and effort it starts on (`./newModel.ts`). */
const models = newModels();
/** A failed turn said once, in the app's words (`./errors.ts`). */
const errors = errorsOf(readKind, readSame);
/** The app's list of models and its words (`./model.ts`): null until the app said, and the page's own picker stands till then. */
let modelsSaid: Models | null = null;
/** What each thread runs on, the same object while the app says the same. */
const modelsKept = new Map<string, { said: string; now: ModelNow }>();
/** What each thread's picker shows, the same object while the app says the same. */
const modesKept = new Map<string, { said: string; shown: ModeShown }>();
/** The answers that did not go, by thread, with why. */
const notSent = new Map<string, { key: string; why: string }>();
/** The app's own browser stands in the page's right panel (Windows, its switch on): `./panelSlot.ts`. */
let browserNative = false;
/** Web access: that browser is on in the PC's window, and the engine's answers nobody. */
let browserOnPc = false;
/** What the gate says once the app's browser took what the page asked to open. */
let browserTook: string | null = null;
const browserListeners = new Set<() => void>();
/** The app's card of its guard's question over the page: how tall it is, and whether it shows. */
let guardCard: { threadId: string; height: number; shown: boolean } | null = null;
/** The agents that are no chat (`./agentRows.ts`), and where the list draws them, with what its search seeks. */
let others: OtherRow[] = [];
let otherWords: OtherWords = { title: "", chats: "", elsewhere: "" };
let otherSlot: { at: HTMLElement; query: string; chats: boolean } | null = null;
const drawOthers = () => {
  if (otherSlot) drawAgentRows(otherSlot.at, others, otherSlot.query, otherWords, inWindow ? (id) => tell({ canvas: id }) : null, otherSlot.chats);
};
/** The folder of the project open in dummyPlane. */
let openFolder = "";
const sameFolder = (a: string, b: string) => a.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase() === b.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

/** The threads the canvas has a card for (`./listed.ts`): null until the app said, and then the page's lists show those alone. */
let listed: Listed | null = null;
const listedListeners = new Set<() => void>();
let hidden: { delegated: ReadonlySet<string>; listed: Listed | null; set: ReadonlySet<string> } | null = null;

/** Where outputs are drawn (`./outputs.ts`): what draws them is loaded with the first, its stylesheet before it. */
declare const __DP_OUTPUTS__: { script: string; styles: string[] };
/** What a card asks the page's right panel to show (`./panelAsks.ts`). */
const panel = panelAsks(() => tell({ changesGone: true }));
let placed = 0;
const placedListeners = new Set<() => void>();
const outputs = outputsOf({
  win: window,
  tell,
  remote: isRemote(window),
  changed: () => {
    placed += 1;
    for (const listener of placedListeners) listener();
  },
  load: async () => {
    await Promise.all(
      __DP_OUTPUTS__.styles.map(
        (href) =>
          new Promise<void>((resolve, reject) => {
            const link = Object.assign(document.createElement("link"), { rel: "stylesheet", href, onload: () => resolve(), onerror: () => reject(new Error(`${href} did not load`)) });
            document.head.append(link);
          }),
      ),
    );
    const drawer = await import(/* @vite-ignore */ __DP_OUTPUTS__.script);
    // The kit too: an output is drawn at once, never as an empty block first.
    await drawer.ready;
    return drawer;
  },
});

/** Web access: the page's way to the app, none in the app's own frame. */
let remote: ReturnType<typeof connectRemote> | null = null;

function tell(message: Record<string, unknown>) {
  remote?.tell(message);
  if (window.parent !== window && parentOrigin) window.parent.postMessage({ dpClient: true, ...message }, parentOrigin);
}

/** A mode picked here, asked of the app (`./mode.ts`). */
const modeAsks = asker((message) => {
  if (!bridge.framed) return false;
  tell(message);
  return true;
});

/** A model, a level or a switch picked here, asked of the app (`./model.ts`). */
const modelAsks = asker<ModelChange>(({ mode: { threadId, mode: change, ask } }) => {
  if (!bridge.framed) return false;
  tell({ model: { threadId, change, ask } });
  return true;
});

/** What is written and not sent, one with the chats' cards (`./drafts.ts`). In the app's window alone: a browser of the person's keeps its own. */
const drafts = pageDrafts(tell);

/** A press that began in the page: the app is told, to end it when it is let go over the app (`./pressRelease.ts`). */
const press = holdPress(window, tell);
keepStrayFiles(window);

/**
 * Text selected with the mouse in the page is copied when let go, as in the app (src/lib/selectCopy.ts): written by
 * this page, in its own frame (the app allows it `clipboard-write`), never read. Off until the app says the switch.
 * Over plain HTTP (web access on the Wi-Fi) a page has no clipboard: nothing is copied, nor said to be.
 */
let copyOn = false;
let copiedWord = "Copied";
watchSelectCopy(window, { enabled: () => copyOn, inScope: () => true, write: async (text) => navigator.clipboard.writeText(text), word: () => copiedWord });

/** The page's column widths, seeded from the address and told to the app as they are saved (`./columns.ts`): the page's storage is new at every start. */
keepColumns(window, tell);

/** The app's background, drawn under the page (`./ground.ts`). */
const ground = holdGround(document);

/** Light or dark, as the page's own code asks it: the app's, never the system's (`./scheme.ts`). */
const sayScheme = holdScheme(window);

function navigate(path: string) {
  if (location.pathname === path) return;
  history.pushState(history.state, "", path);
  // TanStack Router listens to popstate.
  window.dispatchEvent(new PopStateEvent("popstate", { state: history.state }));
}

window.addEventListener("message", (event: MessageEvent<FromApp>) => {
  if (parentOrigin === null) {
    // The app's answer to the hello: from then on, the page talks with that origin alone.
    parentOrigin = window.parent === window ? null : parentOriginOf(event, window.parent, allowed);
    if (parentOrigin !== null) {
      // The app's look (`./framed.css`), and what is the window's alone: the brand stands once, in the app's bar over the
      // page (`./cohesive.css`).
      document.documentElement.dataset.dpFramed = "";
      document.documentElement.dataset.dpWindow = "";
      sayDrawn();
      said = "";
      sayRoute();
      tell({ ready: true });
      drafts.connected();
      outputs.connected();
    }
    return;
  }
  if (event.source !== window.parent || event.origin !== parentOrigin) return;
  take(event.data);
});

/** Whether the app says over the page that the engine is out of reach: the page's own band is then left out. */
let engineSaid = false;

/** What the app asks the page to show: held on the window too, for a part of the page that is not mounted yet. */
function askPage(event: string) {
  (window as { __dpAsked?: string }).__dpAsked = event;
  window.dispatchEvent(new CustomEvent(event));
}

/** What the app says, from its window or, in a browser of the person's, from the page's own server. */
function take(message: FromApp) {
  if (!message || typeof message !== "object" || !("dp" in message)) return;
  if (message.dp === "open" && typeof message.path === "string" && message.path.startsWith("/")) navigate(message.path);
  if (message.dp === "theme") {
    theme = { scheme: message.scheme === "dark" ? "dark" : "light", vars: Object.fromEntries(Object.entries(message.vars).filter(([name, value]) => name.startsWith("--") && typeof value === "string")) };
    // The page lays its own colours again when it hears of a change: the app's go over them after.
    sayScheme(theme.scheme);
    holdTheme();
    if (message.look && typeof message.look.palette === "string") outputs.look({ ...message.look, scheme: theme.scheme });
  }
  if (message.dp === "ground") ground(message);
  if (message.dp === "toasts" && inWindow && Number.isFinite(message.reach)) toastsReach = message.reach;
  if (message.dp === "settings" && inWindow) takeSettings(window, message.values);
  // Settings > Chat > Rows > Customize: the page's own editor, over the chat (the SidebarRowLayoutRow.tsx patch).
  if (message.dp === "sidebarRows" && inWindow) askPage("dp:sidebar-rows");
  // Settings > General > Help: the packages' licences, over the chat (the OpenSourceLicenses.tsx patch).
  if (message.dp === "licences" && inWindow) askPage("dp:licences");
  if (message.dp === "outputs") outputs.take(message);
  if (message.dp === "draft" && inWindow) drafts.hear(message);
  if (message.dp === "newDrafts" && inWindow) drafts.hearNew(message);
  if (message.dp === "outputImage") outputs.image(message);
  if (message.dp === "agents") {
    agents.clear();
    for (const agent of message.agents) agents.set(agent.threadId, agent);
    terminals.clear();
    for (const terminal of message.terminals ?? []) terminals.set(terminal.session, terminal);
    drafts.again();
    others = message.others ?? [];
    otherWords = message.otherWords ?? otherWords;
    openFolder = typeof message.open === "string" ? message.open : "";
    drawOthers();
    version += 1;
    for (const listener of listeners) listener();
    if (Array.isArray(message.listed)) {
      const parents = new Map(Object.entries(message.parents ?? {}).filter(([, parent]) => typeof parent === "string"));
      const next: Listed = { threads: new Set(message.listed), sessions: new Set(terminals.keys()), parents };
      if (!sameListed(listed, next)) {
        listed = next;
        for (const listener of listedListeners) listener();
      }
    }
  }
  if (message.dp === "dock") {
    dock.hear(message.open === true);
    version += 1;
    for (const listener of listeners) listener();
  }
  if (message.dp === "engine") {
    engineSaid = message.said === true;
    version += 1;
    for (const listener of listeners) listener();
    // The engine is there again: the page tries now, as when it is shown again, not at the end of its own wait.
    if (message.back === true) document.dispatchEvent(new Event("visibilitychange"));
  }
  if (message.dp === "around") {
    around = message.around && typeof message.around === "object" ? message.around : null;
    version += 1;
    for (const listener of listeners) listener();
  }
  if (message.dp === "words" && message.sender && typeof message.sender.report === "string") words = { ...words, ...message.sender };
  if (message.dp === "words" && typeof message.states?.ready === "string") stateWords = { ...stateWords, ...message.states };
  if (message.dp === "words" && typeof message.closed === "string") closedWord = message.closed;
  if (message.dp === "words" && typeof message.close === "string") closeWord = message.close;
  if (message.dp === "words" && message.menu) menuWords = { ...message.menu };
  if (message.dp === "newChatIn" && inWindow) newChatIn?.(message as unknown as NewChatIn);
  if (message.dp === "newKinds" && inWindow) {
    kindsHeard?.((message as { kinds?: unknown[] }).kinds ?? []);
    kindsHeard = undefined;
  }
  if (message.dp === "words" && message.commands) commandWords = { ...message.commands };
  if (message.dp === "words" && typeof message.finished === "string") finishedWords = message.finished;
  if (message.dp === "words" && typeof message.archived?.word === "string") archivedWords = { ...archivedWords, ...message.archived };
  if (message.dp === "maySend") closing.heardMaySend(message);
  if (message.dp === "startsIn") startsInGroup.heardStartsIn(message);
  if (message.dp === "words" && message.asks) askWords = { ...askWords, ...message.asks };
  if (message.dp === "words" && message.errors) errors.words(message.errors);
  if (message.dp === "words" && message.modes) modeWords = message.modes;
  if (message.dp === "starts" && message.modes && typeof message.modes === "object") {
    starts = message.modes;
    models.take(message.models);
    version += 1;
    for (const listener of listeners) listener();
  }
  if (message.dp === "modeAnswer") modeAsks.answered(message);
  if (message.dp === "models") {
    modelsSaid = readModels(message.models) ?? modelsSaid;
    version += 1;
    for (const listener of listeners) listener();
  }
  if (message.dp === "modelAnswer") {
    // What it runs on now comes with the answer: the news of every chat follows a moment later.
    const threadId = modelAsks.threadOf(message.ask);
    const agent = threadId === undefined ? undefined : agents.get(threadId);
    if (agent && message.now) {
      agent.model = message.now;
      version += 1;
      for (const listener of listeners) listener();
    }
    modelAsks.answered(message);
  }
  if (message.dp === "notSent" && typeof message.threadId === "string" && typeof message.why === "string") {
    notSent.set(message.threadId, { key: message.key, why: message.why });
    version += 1;
    for (const listener of listeners) listener();
  }
  if (message.dp === "handed" && message.marks && typeof message.marks === "object") {
    for (const [id, mark] of Object.entries(message.marks)) marks.set(id, mark === "line" || mark === "note" ? mark : null);
    for (const [id, { text, files, named }] of Object.entries(message.files ?? {}))
      savedFiles.set(id, { text, ...(files ? { attachments: files.map((file) => ({ ...file, mimeType: file.type === "image" ? "image/png" : "application/octet-stream", sizeBytes: 0 })) } : {}), ...(named ? { named } : {}) });
    version += 1;
    for (const listener of listeners) listener();
  }
  if (message.dp === "browser" && typeof message.native === "boolean") {
    if (typeof message.opened === "string") browserTook = message.opened;
    const onPc = message.onPc === true;
    if (message.native !== browserNative || onPc !== browserOnPc) {
      browserNative = message.native;
      browserOnPc = onPc;
      for (const heard of browserListeners) heard();
    }
  }
  if (message.dp === "guardCard" && inWindow && typeof message.threadId === "string" && Number.isFinite(message.height)) {
    guardCard = message.height > 0 ? { threadId: message.threadId, height: message.height, shown: message.shown === true } : null;
    version += 1;
    for (const listener of listeners) listener();
  }
  if (message.dp === "copySelect") {
    copyOn = message.on === true;
    if (typeof message.word === "string" && message.word.length <= 40) copiedWord = message.word;
  }
  if (message.dp === "file" && [message.environmentId, message.threadId, message.path].every((one) => typeof one === "string" && one !== "")) {
    const { environmentId, threadId, path, line } = message;
    panel.ask({ environmentId, threadId, path, ...(typeof line === "number" ? { line } : {}) });
  }
  if (message.dp === "changes" && [message.environmentId, message.threadId, message.runId].every((one) => typeof one === "string" && one !== "")) {
    const { environmentId, threadId, runId } = message;
    panel.ask({ environmentId, threadId, runId });
  }
  if (message.dp === "focus") focusField(document.querySelector<HTMLElement>("[contenteditable=true]"));
  // Ctrl+B pressed in the app's frame round the page: the page's own button is pressed (the one on screen: it has a hidden twin).
  if (message.dp === "sidebar") [...document.querySelectorAll<HTMLElement>("[data-sidebar-control] [data-slot=sidebar-trigger]")].find((button) => button.offsetWidth > 0)?.click();
  // A drag of the page's (its sidebar's edge) let go over the app, outside the frame: the page ends it here.
  if (message.dp === "release" && Number.isFinite(message.x) && Number.isFinite(message.y)) press.release(message.x, message.y);
}

/**
 * Says once that the page's own screen is drawn (its shell is in the page), not its start any more: the app keeps its own
 * ground over the frame until then, so the start's black page never shows between the app's bars.
 */
function sayDrawn() {
  const drawn = () => document.querySelector("[data-slot=sidebar-wrapper]") !== null;
  if (drawn()) return tell({ drawn: true });
  const watch = new MutationObserver(() => {
    if (!drawn()) return;
    watch.disconnect();
    tell({ drawn: true });
  });
  watch.observe(document.body, { childList: true, subtree: true });
}

// The app's colours, held: the page applies its own theme again when its settings or the system's scheme change (its
// useTheme.ts, themePalette.ts write the same roles and the dark class on the root), and the app's must stay.
let theme: { scheme: "dark" | "light"; vars: Record<string, string> } | null = null;
function holdTheme() {
  if (!theme) return;
  const root = document.documentElement;
  if (root.classList.contains("dark") !== (theme.scheme === "dark")) root.classList.toggle("dark", theme.scheme === "dark");
  // The page's roles reach its tokens only under a theme of its own (`html[data-theme-id]` in its index.css).
  if (!root.dataset.themeId) root.dataset.themeId = "dummyplane";
  for (const [name, value] of Object.entries(theme.vars)) if (root.style.getPropertyValue(name) !== value) root.style.setProperty(name, value);
}
new MutationObserver(holdTheme).observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style", "data-theme-id"] });

// The thread on screen, as the router moves.
let said = "";
const sayRoute = () => {
  if (location.pathname === said) return;
  said = location.pathname;
  tell({ route: said });
  // What hangs on the thread on screen (the terminal toggle, `dockState`) is read again.
  version += 1;
  for (const listener of listeners) listener();
};
for (const name of ["pushState", "replaceState"] as const) {
  const original = history[name].bind(history);
  history[name] = (...args: Parameters<History["pushState"]>) => {
    original(...args);
    queueMicrotask(sayRoute);
  };
}
window.addEventListener("popstate", () => queueMicrotask(sayRoute));
// The hello carries nothing: any origin may receive it (only the app may frame the page, by its frame-ancestors). The
// route and `ready` go once the app answered it, to the origin it answered from.
if (window.parent !== window && allowed.length > 0) window.parent.postMessage({ dpClient: true, hello: true }, "*");

function labelled(read: Read): Sender {
  if (!read) return null;
  if (read.from === "app") return { from: "app", what: words.app, label: words.app, text: read.text };
  if (read.from === "claimed") {
    const what = read.name ? words.claimed.replace("{name}", read.name) : words.claimedApp;
    return { from: "claimed", what, label: what, text: read.text };
  }
  const what = read.what === "report" ? words.report.replace("{status}", words.status[read.status] ?? read.status) : read.what === "task" ? words.task : words.message;
  return { from: "agent", name: read.name, what, label: `${read.name} · ${what}`, text: read.text };
}

/** What the slots read (src/t3-overrides): the agents the app told of, and a way to ask for a chat's card. */
const NO_LINES: FullAutoLine[] = [];
/** The lines of each thread, kept by the identity of what the app last sent, so that the timeline's merge holds. */
const linesKept = new Map<string, { sent: unknown; lines: FullAutoLine[] }>();

/**
 * Whether the page is in the app's window, known from the start (`parentOrigin` waits for the hello): what a row draws
 * must not change under it. A browser of the person's has no Settings, canvas or Windows notifications beside it.
 */
const inWindow = inAppWindow(window);
if (inWindow) watchVeil(document, (veil) => tell({ veil }));

/** Close in place of Delete for a chat with a card, and whether a message may go (`./closing.ts`). */
const closing = closingDoors({ hasCard: (threadId) => bridge.agent(threadId) !== undefined, inWindow, tell, word: () => closeWord });

/** The group a new chat is started in, told to the app before its launch (`./groupStart.ts`). */
const startsInGroup = groupStarts({ inWindow, tell });

/** Where the person reads in each chat, for the page that comes after this one (`./place.ts`). */
const positions = positionsKept(tabStorage(window));
window.addEventListener("pagehide", positions.flush);

const bridge = {
  positions,
  ...closing,
  /** A chat's menu, ended as its card ends it (`./closing.ts`) and, for one chat, in the card's order (`./chatMenu.ts`). */
  closingItems<T extends MenuRow>(items: readonly T[], threadIds: readonly string[], counted = false): readonly T[] {
    const closed = closing.closingItems(items, threadIds, counted);
    if (counted || threadIds.length !== 1) return closed;
    const menu = bridge.agent(threadIds[0]!)?.menu;
    // A browser has no app to run a row of the app's; why one is greyed is the same there.
    return arranged(closed, inWindow ? menu : menu && { off: menu.off }, menuWords);
  },
  /** The other kinds of chat behind "New", asked of the app (src/chat/client/newKinds.ts): none in a browser. */
  newKinds: inWindow
    ? () =>
        new Promise<unknown[]>((resolve) => {
          kindsHeard = resolve;
          tell({ newKinds: true });
        })
    : undefined,
  newKind: (id: string) => tell({ newKind: id }),
  /** The list's new chat of a folder, asked by the app (src/chat/client/worktreeDraft.ts): answers its own end. */
  onNewChatIn: (open: (at: NewChatIn) => void) => {
    newChatIn = open;
    return () => {
      if (newChatIn === open) newChatIn = undefined;
    };
  },
  /**
   * Why a chat's files are not offered back: null where they are, or the app says nothing of the chat. `_asked`: the
   * question as it stands open; the page keeps an answer until what it asked with changes, so it asks with that.
   */
  noRestore: (threadId: string, _asked?: unknown): { why: string } | null => {
    const why = bridge.agent(threadId)?.noRestore;
    return why === undefined ? null : { why };
  },
  /** A row of a chat's menu that the app runs. */
  chatRow: (threadId: string, id: string) => tell({ chatRow: { threadId, id } }),
  startsIn: startsInGroup.startsIn,
  /** What the page's settings show here (`./shown.ts`): its rows and sections, its shortcuts, its pages. */
  settingHidden: (id: string | undefined): boolean => settingHidden(id, inWindow),
  commandHidden,
  pageHidden,
  /** Where dummyPlane sets what a page that is not shown would, and the links at the foot of the page's settings menu. */
  placeOf,
  places: () => (inWindow ? PLACES : []),
  inWindow,
  /** The page's drafts and their uploads, handed over as their module loads (the patch of attachmentUploadQueue.ts). */
  drafts(page: Page) {
    if (inWindow) drafts.attach(page);
  },
  openSettings: (place: Place) => tell({ settings: place }),
  /** Whether where the page is about to go is a page of the app's (`./inApp.ts`): the app was then asked to open it, in its window alone. */
  opensInApp(options: unknown): boolean {
    const page = inWindow ? appPageOf(options) : null;
    if (page) tell({ open: page, ...(page === "settings" ? { at: settingAsked(options) } : {}) });
    return page !== null;
  },
  /** An MCP server's sign-in: shown on the chat's card, in the app's window alone. */
  signIn: (threadId: string): (() => void) | null => (inWindow && agents.has(threadId) ? () => tell({ signIn: threadId }) : null),
  /**
   * Full auto's quiet lines among the page's timeline rows, for the thread on screen (the patch of MessagesTimeline.tsx).
   * `_key`: the lines' key as the page last read it. The page's React compiler keeps an answer until an argument changes, so
   * whatever an answer hangs on is handed in (`hiddenFrom` too).
   */
  withFullAuto<T extends object>(rows: T[], _key?: string): T[] {
    const threadId = threadOfPath(location.pathname);
    const sent = threadId ? agents.get(threadId)?.fullAuto : undefined;
    if (!threadId || !sent) return rows;
    let kept = linesKept.get(threadId);
    if (kept?.sent !== sent) {
      kept = { sent, lines: linesOf(sent) };
      linesKept.set(threadId, kept);
    }
    return withFullAutoRows(rows, kept.lines.length > 0 ? kept.lines : NO_LINES);
  },
  /** What would make the timeline's lines differ: the ids of the thread on screen's lines (a redraw only when they change). */
  fullAutoKey(): string {
    const threadId = threadOfPath(location.pathname);
    return threadId ? linesOf(agents.get(threadId)?.fullAuto).map((line) => line.id).join(" ") : "";
  },
  /** What opens a file or a turn's changes asked for from a card; what was asked for before it was there opens now. */
  opensInPanel: panel.opens,
  /** True once the app answered the hello. */
  get framed() {
    return parentOrigin !== null || remote?.connected() === true;
  },
  agent(threadId: string): Agent | undefined {
    const agent = agents.get(threadId);
    if (agent || !threadId.startsWith("import:")) return agent;
    const terminal = terminals.get(threadId.split(":").slice(2).join(":"));
    return terminal && { ...terminal, threadId };
  },
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  version: () => version,
  /** Which chats need the person, as their cards say (`./needsYou.ts`): read by the list, its groups, search and the archive. */
  waits: () => waits(agents.values()),
  rowStatus,
  stillFailed,
  needsYou,
  /** The app's word for a thread's state as one string: it differs only when the word or its mark does. */
  saidKey(threadId: string): string {
    const said = bridge.agent(threadId)?.said;
    return said ? `${said.dot} ${said.word}` : "";
  },
  /**
   * What a row shows as its state (`standOf`, the SidebarThreadRow.tsx patch), in the place of `theirs`: the page's
   * word and icon, which stay where the page says its own (a woken chat, its connection). A chat read and at rest says
   * Ready, as its card does: every row has a word. No mark beside it, as the row starts with one (`rowDot`).
   * `_said` (`saidKey`): as `withFullAuto`'s `_key`, what the answer hangs on.
   */
  rowStand<T extends { label: string; icon: string; className: string } | null>(threadId: string, status: string, theirs: T, _said?: string): T {
    if (theirs?.icon === "woke") return theirs;
    const stand = standOf(status, bridge.agent(threadId)?.said, stateWords);
    if (!stand) return theirs;
    return { label: stand.word, icon: theirs?.icon ?? "done", className: inkOf(stand.dot) } as T;
  },
  /** The dot a row starts with, as its card's (`./needsYou.ts` `dotOf`): the classes that draw it (./parts.css). */
  rowDot: (threadId: string, status: string, _said?: string): string => markOf(dotOf(status, bridge.agent(threadId)?.said, stateWords)),
  /** Whether a chat, or the folder of an unsent one, is of another project than the one open in dummyPlane. */
  away: (threadId: string): boolean => agents.get(threadId)?.away === true,
  awayFolder: (folder: string | undefined): boolean => Boolean(openFolder && folder && !sameFolder(folder, openFolder)),
  /** The same for a search result and the archive, which say only who needs the person: null for any other. `dotted`: the row starts with its dot. */
  rowNeeds(threadId: string, status: string, dotted?: boolean) {
    const stand = needsYou(status) ? standOf(status, bridge.agent(threadId)?.said, stateWords) : null;
    return stand ? { label: stand.word, icon: stand.dot === "error" ? ("failed" as const) : ("input" as const), className: dotted ? inkOf(stand.dot) : `${inkOf(stand.dot)} ${markOf(stand.dot)}` } : null;
  },
  /** What a row of the list says its agent is on: null for a thread with no card, or an agent with nothing said. */
  doing(threadId: string, _version?: number): string | null {
    return agents.get(threadId)?.doing ?? null;
  },
  /** What stands around the agent of the thread on screen, for the page's header: null on another page, or outside the app. */
  around(_version?: number): Around | null {
    return around && around.threadId !== null && around.threadId === threadOfPath(location.pathname) ? around : null;
  },
  /** Keeps the header's row clear of them, whatever their width (`./headerRoom.ts`). Answers the stop: a ref of theirs. */
  aroundRoom: (at: HTMLElement) => holdRoom(window, at),
  /** The page's notices, kept off the message field and off the app's own (`./noticePlace.ts`). */
  watchNotices: (box: HTMLElement) => watchNotices(box, () => toastsReach),
  /** Whether a binding's keys are dummyPlane's here: its action shows no key (the keybindings.ts patch, `./keys.ts`). */
  takes: (binding: PageBinding) => inWindow && isTakenFromPage(binding, /mac/i.test(navigator.platform)),
  /** A press on one of them: the app opens its panel beside the page, shows the card, or goes to who waits. */
  aroundPress(what: "notes" | "steps" | "board" | "edit" | "canvas" | "waiting") {
    tell({ around: what });
  },
  /** What the page's lists hide (`useDelegatedUnderParent`, patched): its own set, and every thread with no card on the canvas. */
  subscribeListed(listener: () => void) {
    listedListeners.add(listener);
    return () => listedListeners.delete(listener);
  },
  /** Up and Down between the details card's grips (`./grips.ts`). */
  gripKey,
  listed: () => listed,
  /**
   * The list's place for the agents that are no chat: a ref of the page's, drawn anew as they or the search change.
   * `chats`: whether any chat is listed under them, for their "Chats" heading.
   */
  agentRows(at: HTMLElement | null, query: string, chats = true) {
    if (!at) return;
    otherSlot = { at, query, chats };
    drawOthers();
  },
  /** Whether its search finds one of them: the page then does not say it found nothing. */
  agentsFound: (query: string): boolean => rowsFound(others, query).length > 0,
  /**
   * What the page's search says beside a chat in place of the PC's name (one PC: never its name): "Closed" for a chat whose
   * card the canvas closed (opening it brings the card back, src/chat/client/bridge.ts), else nothing.
   */
  searchNote: (threadId: string): string | null => (listed && !isListed(listed, threadId) ? closedWord : null),
  /** What the search, the palette and the slot say of an archived chat, and the press that takes it out. */
  archivedWord: () => archivedWords.word,
  archivedWords: () => archivedWords,
  /** The chats whose card the canvas closed, which the sidebar's search finds too (`./listed.ts`). */
  closedChats: <T extends { id: string }>(threads: readonly T[], hidden: ReadonlySet<string>): readonly T[] => closedChats(threads, hidden),
  /** The page's "N more" older settled threads, counting only those with a card (`./listed.ts`). */
  unloadedCount: (loaded: readonly { id: string }[], theirs: number) => (listed ? unloadedListed(listed, loaded, theirs) : theirs),
  /** The Active rows with each family of agents in the order of its tree (`./families.ts`). */
  familyOrder: <T extends { id: string; group?: { id: string } | null; activeOrderKey?: string | null }>(rows: readonly T[]): readonly T[] =>
    listed ? inFamilyOrder(rows, listed.parents) : rows,
  /** The moment a chat is placed by in the list: one at work keeps the place it had (`../src/engine/manage/workPlace.ts`). */
  placeAt: chatPlaces(),
  /** What `restOf` hangs on besides the page's own chats: which the app says are at work, wait or failed. */
  nowKey: () => nowKey(agents.values()),
  /** Where the finished sub-agents stand: under one line in their group, or in Settled with their main chat (`./finished.ts`). `_now`: `nowKey`. */
  restOf: <T extends Finishable>(list: Parameters<typeof restOf<T>>[0], statusOf: (chat: T) => string, open: string | null, _now?: string) =>
    listed ? restOf(list, { parents: listed.parents, carded: (id) => listed!.threads.has(id), statusOf: (chat) => statusNow(statusOf(chat), bridge.agent(chat.id)?.said), open }) : null,
  finishedWord: (count: number): string => finishedWords.replace("{count}", String(count)),
  hiddenFrom(delegated: ReadonlySet<string>, _listed?: unknown): ReadonlySet<string> {
    if (hidden?.delegated !== delegated || hidden.listed !== listed) hidden = { delegated, listed, set: offCanvas(delegated, listed) };
    return hidden.set;
  },
  /** The sub-agents dummyPlane opened under a thread, as text, so that it only differs when they do (`./families.ts`). */
  subagentsOf: (threadId: string): string => JSON.stringify(listed ? familyUnder(threadId, listed.parents) : []),
  /** Whether dummyPlane's own terminals can open under the page: framed by the app, on a chat it writes to here. */
  terminalHere(threadId: string): boolean {
    const agent = agents.get(threadId);
    return parentOrigin !== null && agent !== undefined && agent.readOnly === undefined;
  },
  /** Asks for dummyPlane's own dock under the page, for a thread, or its closing. */
  terminal: (threadId: string | null, open: boolean) => tell({ terminal: { threadId, open } }),
  /** The dock as the header's toggle shows it, for the thread on screen (`./dock.ts`). */
  dockState(): DockState {
    return dock.state(threadOfPath(location.pathname));
  },
  toggleDock: (threadId: string) => dock.toggle(threadId),
  /**
   * Who sent a message of the person's side, read as the app's own feed reads it (src/engine/together/sender.ts): the
   * person (`sender` null), another agent, dummyPlane, or one that only says it is from an agent. The engine's marks
   * decide (`creationSource` "mcp", which the gate keeps from the page); for a message it imported from a saved session,
   * and for one that opens with dummyPlane's note, the app is asked what it handed, and the answer comes with `subscribe`.
   */
  who(message: Message): Who {
    const by = message.creationSource === "mcp" || message.createdBy === "agent" ? ("agent" as const) : undefined;
    const origin = !by && (message.creationSource === "server" || message.createdBy === "system") ? ("unknown" as const) : undefined;
    const asks = !by && (origin !== undefined || message.text.includes("[dummyPlane] Your last turn was stopped by dummyPlane"));
    if (asks && !marks.has(message.id) && !asking.has(message.id)) {
      if (asking.size === 0) queueMicrotask(() => {
        tell({ who: [...asking].map(([id, one]) => ({ id, ...one })) });
        asking.clear();
      });
      asking.set(message.id, { text: message.text, saved: origin !== undefined });
    }
    // Its files are lines of its text there: read back by the app, as the canvas card reads them.
    const saved = origin ? savedFiles.get(message.id) : undefined;
    const read = (readWho as (m: { text: string; by?: "agent"; origin?: "unknown" }, handed: Handed | null) => { sender: Read; note: string | null; text: string })(
      { text: saved?.text ?? message.text, by, origin },
      asks ? (marks.get(message.id) ?? null) : null,
    );
    return { ...read, sender: labelled(read.sender), ...(saved?.attachments ? { attachments: saved.attachments } : {}), ...(saved?.named ? { named: saved.named } : {}) };
  },
  /**
   * The pictures of a message by their numbers (src/engine/pictureNumbers.ts), as the card has them: in what the page sends,
   * in what it shows of a message sent from either view, and in words copied out of one.
   */
  sentByNumber,
  shownByNumber(message: NumberedMessage): ReturnType<typeof shownByNumber> {
    const known = numbered.get(message) ?? shownByNumber(message);
    numbered.set(message, known);
    return known;
  },
  linkedByNumber,
  /** What thread `threadId`'s permission picker shows, in the card's words: null until the app said. */
  modeOf(threadId: string): ModeShown | null {
    const mode = agents.get(threadId)?.mode;
    if (!mode || !modeWords) return null;
    const said = JSON.stringify([mode, modeWords]);
    let kept = modesKept.get(threadId);
    if (kept?.said !== said) modesKept.set(threadId, (kept = { said, shown: modeShown(mode, modeWords, !inWindow) }));
    return kept.shown;
  },
  /** What a new chat of project `project` starts in, and the most it may (`./newMode.ts`). */
  newMode: (project: string | null) => newModeIn(starts, project, inWindow),
  heldTo,
  /** The model and effort a new chat of project `project` starts on, and those the page's list must have (`./newModel.ts`). */
  newModel: (project: string | null) => models.of(project),
  startModels: () => models.models(),
  asStarted,
  draftMode,
  /** The page's modes for it, those that would not run greyed. */
  newModeOptions: <T extends { mode: string; disabledReason?: string }>(options: readonly T[], most: string): readonly T[] =>
    optionsUpTo(options, most, (inWindow ? modeWords?.presetAsks : modeWords?.onPc) ?? "Set on the PC, in dummyPlane", modeWords && { label: modeWords.names.plan, description: modeWords.does.plan.join(". ") }),
  /** A mode picked for it: null once the app did as the card does, else the words that say it was not. */
  async pickMode(threadId: string, name: string): Promise<string | null> {
    const mode = chatModeNamed(name);
    const why = mode ? await modeAsks.ask(threadId, mode) : "";
    return why === "" ? (modeWords?.failed ?? "Could not change its permissions") : why;
  },
  /** The app's list of models, its names and its words: null until the app said. */
  models: (): Models | null => modelsSaid,
  /** What thread `threadId` runs on, as its card says it: null for one with no card. */
  modelOf(threadId: string): ModelNow | null {
    const now = agents.get(threadId)?.model;
    if (!now) return null;
    const said = JSON.stringify(now);
    let kept = modelsKept.get(threadId);
    if (kept?.said !== said) modelsKept.set(threadId, (kept = { said, now }));
    return kept.now;
  },
  /** A model, a level or a switch picked for it: null once the app did as the card does, else the words that say it was not. */
  async pickModel(threadId: string, change: ModelChange): Promise<string | null> {
    const why = await modelAsks.ask(threadId, change);
    return why === "" ? (modelsSaid?.words.failed ?? "The chat could not change its model") : why;
  },
  /**
   * The question thread `threadId`'s last reply ends on, the card's words, and the answer that did not go. `_version`: as
   * `withFullAuto`'s `_key`, what the answer hangs on.
   */
  asked(threadId: string, _version?: number): { ask: Ask; words: AskWords; failed: { why: string } | null } | null {
    const ask = agents.get(threadId)?.asks;
    if (!ask) return null;
    const failed = notSent.get(threadId);
    return { ask, words: askWords, failed: failed?.key === ask.key ? failed : null };
  },
  /**
   * The card of the plan thread `threadId`'s reply proposes, and the yes that did not go. In the app's window alone: a
   * browser of the person's cannot give a chat more than it has. `_version`: as `withFullAuto`'s `_key`.
   */
  planAsked(threadId: string, _version?: number): { plan: PlanAsk; failed: { why: string } | null } | null {
    const agent = inWindow ? agents.get(threadId) : undefined;
    const plan = agent?.readOnly === undefined ? agent?.planAsk : undefined;
    if (!plan) return null;
    const failed = notSent.get(threadId);
    return { plan, failed: failed?.key === plan.key ? failed : null };
  },
  /** The person's press on that card: the app changes the chat's permission and says yes, as its card does. */
  goAhead: (threadId: string, key: string, mode: string) => tell({ planAnswer: { threadId, key, mode } }),
  /** What thread `threadId`'s agent reported it is blocked on: answered by a message. */
  blocked: (threadId: string, _version?: number): Blocked | null => agents.get(threadId)?.blocked ?? null,
  /** The person's press on that card: the app answers in its own words, or puts the question aside in both views. */
  answerAsked: (threadId: string, key: string, answer: "yes" | "no" | "aside") => tell({ asked: { threadId, key, answer } }),
  /** Where outputs stand among a thread's rows (`./outputs.ts`), and what tells that they moved. */
  outputPlaces: (key: string | null, rows: readonly TurnRow[]) => outputs.placesIn(key, rows),
  outputsMoved: () => placed,
  subscribeOutputs(listener: () => void) {
    placedListeners.add(listener);
    return () => void placedListeners.delete(listener);
  },
  mountOutput: (place: string, title: string, at: HTMLElement) => outputs.mount(place, title, at),
  errorShown: errors.shown,
  errorRepeats: errors.repeats,
  errorInRows: errors.inRows,
  /** Whether what the page said went wrong in a thread is over (`./errorOver.ts`). */
  errorOver,
  /** The app's words for the rows of senders (src/chat/messages.ts `sender`). */
  words: () => words,
  /** An agent's mark beside its name, as the app's own feed draws it (src/engine/together/sender.ts `agentMark`). */
  mark: (name: string, threadId?: string): { initial: string; tint: string } => (threadId ? agents.get(threadId)?.marks?.[name] : undefined) ?? (agentMark as (name: string) => { initial: string; tint: string })(name),
  /** The chat has a card on a canvas: its group is the card's, never changed from the client. */
  hasCard: (threadId: string) => agents.has(threadId),
  showOnCanvas: (threadId: string) => tell({ canvas: threadId }),
  /**
   * A message that is a command the app has its own place for (`/resume`): the app is asked to open it, and nothing is
   * sent. Its own window alone: a browser of the person's sends it as before.
   */
  appCommand(threadId: string, text: string): boolean {
    if (!inWindow || !agents.has(threadId) || !appCommand(text)) return false;
    tell({ command: { threadId, text } });
    return true;
  },
  /** `commands`, the engine's, for the `/` menu, with the app's own in place of those it has its place for. */
  withCommands<T extends { name: string; description?: string }>(threadId: string | null, commands: readonly T[]): readonly (T | { name: string; description: string })[] {
    if (!inWindow || !threadId || !agents.has(threadId)) return commands;
    const ours = APP_COMMANDS.map((name) => ({ name, description: commandWords[name] ?? "" }));
    return [...ours, ...commands.filter((one) => !ours.some(({ name }) => name === one.name))];
  },
  /** The quiet line's way to the conversation before this one. */
  openEarlier: (threadId: string) => tell({ earlier: threadId }),
  /** Whether the right panel shows the app's own browser in place of the page's. */
  browserNative: () => browserNative,
  /** Whether a browser can show in thread `threadId`'s panel (`./browserHere.ts`); `engine`: the page's own can. */
  browserHere: (threadId: string | null, engine: boolean): boolean => browserHere({ native: browserNative, onPc: browserOnPc, card: threadId !== null && agents.has(threadId), engine }),
  /** Why none can, for a greyed entry: undefined where the page's own words hold. */
  browserWhy: (): string | undefined => browserWhy(browserNative, browserOnPc),
  /** Web access: why no browser shows in this page, or null where one does. */
  browserElsewhere: (): string | null => (browserOnPc ? ON_PC : null),
  /** The page's tab was refused because the app's browser took what it was to show: the panel shows that browser. */
  browserTook: (error: unknown): boolean => tookByApp(error, browserNative, browserTook),
  subscribeBrowser(heard: () => void): () => void {
    browserListeners.add(heard);
    return () => void browserListeners.delete(heard);
  },
  /** The slot the app's browser is laid over: where it is, shown or not, covered or not (`./panelSlot.ts`). */
  watchBrowserSlot: (slot: HTMLElement, threadId: string, visible: boolean) => watchSlot(window, slot, threadId, visible, tell),
  engineSaid: () => engineSaid,
  /** The page tries its connection again: the app tries the engine under it too. */
  retryEngine: () => tell({ engine: "retry" }),
  /** A chat in terminal view goes back to chat view (the app does it, as its own banner does). */
  backToChat: (threadId: string) => tell({ back: threadId }),
  /** The thread of a request that is dummyPlane's guard's question, or undefined for any other request. */
  guardedThread(requestId: string): string | undefined {
    for (const agent of agents.values()) if (agent.guarded?.includes(requestId)) return agent.threadId;
    return undefined;
  },
  /** The room the app may lay its card of that question over, in its own window alone: a browser of the person's has no such card. */
  watchGuardSlot: inWindow ? (slot: HTMLElement, threadId: string) => watchSlot(window, slot, threadId, true, tell, "guard") : undefined,
  guardCard: (threadId: string) => (guardCard?.threadId === threadId ? guardCard : null),
};
const dock = pageDock({ here: (threadId) => bridge.terminalHere(threadId), tell: (threadId, open) => bridge.terminal(threadId, open) });
(window as unknown as { __dpBridge: typeof bridge }).__dpBridge = bridge;
// In the app's window: dummyPlane's shortcuts go to the app, and the window zooms here no more than on the app's own page.
if (inWindow) {
  forwardShortcuts(window, { framed: () => parentOrigin !== null, tell: (shortcut) => tell({ shortcut }) });
  installPageZoomGuard(window);
  installNativeMenuRule(window);
}
if (isRemote(window)) {
  // A paired browser's page wears what the window's does (`./framed.css`): the app sends it the same tokens.
  document.documentElement.dataset.dpFramed = "";
  // In the whole app's Chats tab, whose bar right over the page carries the brand (`./cohesive.css`).
  if (window.parent !== window) document.documentElement.dataset.dpBarred = "";
  remote = connectRemote(window, (message) => take(message as FromApp), () => {
    said = "";
    sayRoute();
  });
  void offerWholeApp(window);
}
