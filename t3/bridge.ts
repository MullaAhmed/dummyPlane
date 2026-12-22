// dummyPlane's side inside the Chat view's client (built in by t3/vite.config.ts as /@dp-bridge; no T3 module is
// touched). It talks with the app that frames the page, by postMessage, with that page's origin alone:
// - the app opens a thread (`open`), gives its look (`theme`: CSS variables over T3's own), and says what each chat's
//   agent is doing (`agents`: its name, state, steps, board card, report, memory), which the slot in the thread shows;
// - the page tells the app the thread on screen (`route`), asks for a chat's card (`canvas`) and for dummyPlane's
//   terminal dock (`terminal`: T3's own terminal is not served).

// @ts-expect-error resolved by t3/vite.config.ts: the app's own reader (src/engine/together/sender.ts), or a stub.
import { senderOf as readSender } from "dp:sender";

type Sender = { from: "agent"; name: string; text: string } | { from: "app"; text: string } | null;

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
};
/** An agent in terminal view: its conversation's imported thread (`import:<instance>:<session>`) is read only. */
type Terminal = Omit<Agent, "threadId" | "card" | "report" | "waiting" | "readOnly"> & { session: string; readOnly: string };
type FromApp =
  | { dp: "open"; path: string }
  | { dp: "theme"; scheme: "dark" | "light"; vars: Record<string, string> }
  | { dp: "agents"; agents: Agent[]; terminals?: Terminal[] }
  | { dp: "focus" };

// The page that frames this one: only the app may (the proxy's frame-ancestors), so its origin is the app's.
const parentOrigin = (() => {
  if (window.parent === window) return null;
  try {
    return document.referrer ? new URL(document.referrer).origin : null;
  } catch {
    return null;
  }
})();

const agents = new Map<string, Agent>();
const terminals = new Map<string, Terminal>();
const listeners = new Set<() => void>();
let version = 0;

function tell(message: Record<string, unknown>) {
  if (window.parent !== window && parentOrigin) window.parent.postMessage({ dpClient: true, ...message }, parentOrigin);
}

function navigate(path: string) {
  if (location.pathname === path) return;
  history.pushState(history.state, "", path);
  // TanStack Router listens to popstate.
  window.dispatchEvent(new PopStateEvent("popstate", { state: history.state }));
}

window.addEventListener("message", (event: MessageEvent<FromApp>) => {
  if (event.source !== window.parent || parentOrigin === null || event.origin !== parentOrigin) return;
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
  }
  if (message.dp === "focus") (document.querySelector<HTMLElement>("[contenteditable=true]") ?? undefined)?.focus();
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
sayRoute();
tell({ ready: true });

/** What the slots read (src/t3-overrides): the agents the app told of, and a way to ask for a chat's card. */
const bridge = {
  framed: parentOrigin !== null,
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
  /** The terminal drawer of a thread opened or closed: dummyPlane's own dock shows under the page. */
  terminal: (threadId: string | null, open: boolean) => tell({ terminal: { threadId, open } }),
  /** Who sent a message an agent's (the engine's `createdBy`): another agent by name, or dummyPlane; null for the person's. */
  senderOf: (text: string): Sender => (readSender as (m: { text: string; by: "agent" }) => Sender)({ text, by: "agent" }),
  /** The chat has a card on a canvas: its group is the card's, never changed from the client. */
  hasCard: (threadId: string) => agents.has(threadId),
  showOnCanvas: (threadId: string) => tell({ canvas: threadId }),
};
(window as unknown as { __dpBridge: typeof bridge }).__dpBridge = bridge;
