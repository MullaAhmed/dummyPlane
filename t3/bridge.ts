// dummyPlane's side inside the Chat view's client (built in by t3/vite.config.ts as /@dp-bridge; no T3 module is
// touched). It talks with the app that frames the page, by postMessage, with that page's origin alone:
// - the app opens a thread (`open`), gives its look (`theme`: CSS variables over T3's own) and its words (`words`), and says what each chat's
//   agent is doing (`agents`: its name, state, steps, board card, report, memory), which the slot in the thread shows;
// - the page tells the app the thread on screen (`route`), asks for a chat's card (`canvas`) and for dummyPlane's
//   terminal dock (`terminal`: T3's own terminal is not served);
// - a drag that began in the page (its sidebar's edge) and is let go over the app, outside the frame, is ended by the
//   page when the app says where it saw the release (`pressed` to the app, `release` back: `./pressRelease.ts`);
// - the widths of T3's columns are kept by the app, not by this page's storage (new at every start): the page is
//   opened with them (`#dp-layout=…`) and says each it saves (`layout`: `./columns.ts`).

// @ts-expect-error resolved by t3/vite.config.ts: the app's own reader (src/engine/together/sender.ts), or a stub.
import { senderOf as readSender } from "dp:sender";
import { appOrigins, parentOriginOf } from "./handshake";
import { inFamilyOrder } from "./families";
import { isListed, offCanvas, sameListed, unloadedListed, type Listed } from "./listed";
import { keepColumns } from "./columns";
import { holdPress } from "./pressRelease";

type Read =
  | { from: "agent"; what: "message" | "task"; name: string; text: string }
  | { from: "agent"; what: "report"; name: string; status: string; text: string }
  | { from: "app"; text: string }
  | null;
/** Who sent it and what it is, in the app's words (`label`: "Joker · reported: done", "From dummyPlane"). */
type Sender = { from: "agent" | "app"; name?: string; label: string; text: string } | null;
type Words = { message: string; task: string; report: string; status: Record<string, string>; app: string };

type Agent = {
  threadId: string;
  name: string;
  state: string;
  steps: { title: string; state: string }[];
  card?: { title: string; board: string; column: string };
  report?: { word: string; summary: string };
  waiting?: string;
  memory?: string;
  /** Why the thread is read only: an agent in terminal view writes its conversation. */
  readOnly?: string;
  /** A chat in terminal view: the way back to chat view, and why not now when it cannot. */
  back?: { label: string; why: string | null };
  /** The requests that are dummyPlane's guard's questions: answered in dummyPlane alone (the gate refuses them here). */
  guarded?: string[];
};
/** An agent in terminal view: its conversation's imported thread (`import:<instance>:<session>`) is read only. */
type Terminal = Omit<Agent, "threadId" | "card" | "report" | "waiting" | "readOnly" | "back" | "guarded"> & { session: string; readOnly: string };
type FromApp =
  | { dp: "open"; path: string }
  | { dp: "theme"; scheme: "dark" | "light"; vars: Record<string, string> }
  | { dp: "agents"; agents: Agent[]; terminals?: Terminal[]; listed?: string[]; parents?: Record<string, string> }
  | { dp: "focus" }
  | { dp: "release"; x: number; y: number }
  | { dp: "words"; sender: Words; closed?: string };

// Who frames the page: only the app may (the proxy's frame-ancestors). Its origin is learned from its answer to the
// page's hello, checked against the origins the proxy wrote into the page (`./handshake.ts`), never from the referrer.
const allowed = appOrigins(document);
/** Null until the app answered the hello. */
let parentOrigin: string | null = null;

const agents = new Map<string, Agent>();
const terminals = new Map<string, Terminal>();
const listeners = new Set<() => void>();
let words: Words = { message: "sent a message", task: "gave this task", report: "reported: {status}", status: {}, app: "From dummyPlane" };
let version = 0;
let closedWord = "Closed";
/** The threads the canvas has a card for (`./listed.ts`): null until the app said, and then T3's lists show those alone. */
let listed: Listed | null = null;
const listedListeners = new Set<() => void>();
let hidden: { delegated: ReadonlySet<string>; listed: Listed | null; set: ReadonlySet<string> } | null = null;

function tell(message: Record<string, unknown>) {
  if (window.parent !== window && parentOrigin) window.parent.postMessage({ dpClient: true, ...message }, parentOrigin);
}

/** A press that began in the page: the app is told, to end it when it is let go over the app (`./pressRelease.ts`). */
const press = holdPress(window, tell);

/** T3's column widths, seeded from the address and told to the app as they are saved (`./columns.ts`): the page's storage is new at every start. */
keepColumns(window, tell);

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
      said = "";
      sayRoute();
      tell({ ready: true });
    }
    return;
  }
  if (event.source !== window.parent || event.origin !== parentOrigin) return;
  const message = event.data;
  if (!message || typeof message !== "object" || !("dp" in message)) return;
  if (message.dp === "open" && typeof message.path === "string" && message.path.startsWith("/")) navigate(message.path);
  if (message.dp === "theme") {
    const root = document.documentElement;
    root.classList.toggle("dark", message.scheme === "dark");
    for (const [name, value] of Object.entries(message.vars)) if (name.startsWith("--")) root.style.setProperty(name, value);
  }
  if (message.dp === "agents") {
    agents.clear();
    for (const agent of message.agents) agents.set(agent.threadId, agent);
    terminals.clear();
    for (const terminal of message.terminals ?? []) terminals.set(terminal.session, terminal);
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
  if (message.dp === "words" && message.sender && typeof message.sender.report === "string") words = message.sender;
  if (message.dp === "words" && typeof message.closed === "string") closedWord = message.closed;
  if (message.dp === "focus") (document.querySelector<HTMLElement>("[contenteditable=true]") ?? undefined)?.focus();
  // A drag of the page's (its sidebar's edge) let go over the app, outside the frame: the page ends it here.
  if (message.dp === "release" && Number.isFinite(message.x) && Number.isFinite(message.y)) press.release(message.x, message.y);
});

// The thread on screen, as the router moves.
let said = "";
const sayRoute = () => {
  if (location.pathname === said) return;
  said = location.pathname;
  tell({ route: said });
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

/** What the slots read (src/t3-overrides): the agents the app told of, and a way to ask for a chat's card. */
const bridge = {
  /** True once the app answered the hello. */
  get framed() {
    return parentOrigin !== null;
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
  /** What T3's lists hide (`useDelegatedUnderParent`, patched): its own set, and every thread with no card on the canvas. */
  subscribeListed(listener: () => void) {
    listedListeners.add(listener);
    return () => listedListeners.delete(listener);
  },
  listed: () => listed,
  /**
   * What T3's search says beside a chat in place of the PC's name (one PC: never its name): "Closed" for a chat whose
   * card the canvas closed (opening it brings the card back, src/chat/client/bridge.ts), else nothing.
   */
  searchNote: (threadId: string): string | null => (listed && !isListed(listed, threadId) ? closedWord : null),
  /** T3's "N more" older settled threads, counting only those with a card (`./listed.ts`). */
  unloadedCount: (loaded: readonly { id: string }[], theirs: number) => (listed ? unloadedListed(listed, loaded, theirs) : theirs),
  /** The Active rows with each family of agents in the order of its tree (`./families.ts`). */
  familyOrder: <T extends { id: string; group?: { id: string } | null; activeOrderKey?: string | null }>(rows: readonly T[]): readonly T[] =>
    listed ? inFamilyOrder(rows, listed.parents) : rows,
  hiddenFrom(delegated: ReadonlySet<string>): ReadonlySet<string> {
    if (hidden?.delegated !== delegated || hidden.listed !== listed) hidden = { delegated, listed, set: offCanvas(delegated, listed) };
    return hidden.set;
  },
  /** The terminal drawer of a thread opened or closed: dummyPlane's own dock shows under the page. */
  terminal: (threadId: string | null, open: boolean) => tell({ terminal: { threadId, open } }),
  /** Who sent a message an agent's (the engine's `createdBy`): another agent by name, or dummyPlane; null for the person's. */
  senderOf: (text: string): Sender => {
    const read = (readSender as (m: { text: string; by: "agent" }) => Read)({ text, by: "agent" });
    if (!read) return null;
    if (read.from === "app") return { from: "app", label: words.app, text: read.text };
    const what = read.what === "report" ? words.report.replace("{status}", words.status[read.status] ?? read.status) : read.what === "task" ? words.task : words.message;
    return { from: "agent", name: read.name, label: `${read.name} · ${what}`, text: read.text };
  },
  /** The chat has a card on a canvas: its group is the card's, never changed from the client. */
  hasCard: (threadId: string) => agents.has(threadId),
  showOnCanvas: (threadId: string) => tell({ canvas: threadId }),
  /** A chat in terminal view goes back to chat view (the app does it, as its own banner does). */
  backToChat: (threadId: string) => tell({ back: threadId }),
  /** The thread of a request that is dummyPlane's guard's question, or undefined for any other request. */
  guardedThread(requestId: string): string | undefined {
    for (const agent of agents.values()) if (agent.guarded?.includes(requestId)) return agent.threadId;
    return undefined;
  },
};
(window as unknown as { __dpBridge: typeof bridge }).__dpBridge = bridge;
