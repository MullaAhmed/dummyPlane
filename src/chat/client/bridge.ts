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
import { stateWords } from "@/agents/messages";
import { currentTheme, themeStore } from "@/app/theme";
import { engineMessages } from "@/engine/messages";
import { isEnginePayload } from "@/engine/nodes";
import { messages } from "@/i18n";
import { heldBy } from "@/kanban/carriedCards";
import { agentActivityStore } from "@/store/agentActivity";
import { agentRamStore } from "@/store/agentRam";
import { asideNodeOf, asideThreadOf } from "@/engine/chatAside";
import { terminalOfImport } from "@/engine/terminalView";
import { nodeNameOf, nodesStore, sessionOf, terminalOf } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import { chatViewStore, showOnCanvas } from "../chatViewStore";
import { dockStore, terminalsIn, toggleDock } from "../terminal/dock";

/** What the page says. */
type FromClient = { dpClient: true; route?: string; canvas?: string; ready?: true; terminal?: { threadId: string | null; open: boolean } };

/** The client's variables, from the app's tokens: read off the app's own root, so a theme change carries over. */
const VARIABLES: Record<string, string> = {
  "--background": "--dp-canvas",
  "--foreground": "--dp-text",
  "--card": "--dp-surface",
  "--card-foreground": "--dp-text",
  "--popover": "--dp-surface-2",
  "--popover-foreground": "--dp-text",
  "--muted": "--dp-surface-2",
  "--muted-foreground": "--dp-text-2",
  "--border": "--dp-line",
  "--input": "--dp-line-strong",
  "--primary": "--dp-accent",
  "--primary-foreground": "--dp-accent-ink",
  "--ring": "--dp-accent",
  "--sidebar": "--dp-surface",
  "--sidebar-foreground": "--dp-text",
};

export function themeMessage() {
  const style = getComputedStyle(document.documentElement);
  const vars = Object.fromEntries(Object.entries(VARIABLES).flatMap(([theirs, ours]) => {
    const value = style.getPropertyValue(ours).trim();
    return value ? [[theirs, value]] : [];
  }));
  return { dp: "theme", scheme: currentTheme(), vars } as const;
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
    return [
      {
        threadId: payload.engine.threadId,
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
      },
    ];
  });
  // Chats switched to terminal view: their own thread is read only here while the terminal goes on (`@/engine/chatAside`).
  const aside = Object.entries(nodes).flatMap(([nodeId, record]) => {
    const payload = terminalOf(record);
    const threadId = asideThreadOf(payload);
    if (!payload || !threadId || isClosed(nodeId)) return [];
    const activity = activities[nodeId]?.activity ?? "idle";
    return [
      {
        threadId,
        name: nodeNameOf(record) ?? payload.name ?? "",
        state: activity === "working" ? words.working : activity === "waiting" ? words.waiting : words.ready,
        readOnly: messages(engineMessages).clientGate.asideView,
        ...(ram[nodeId] ? { memory: ram[nodeId].text } : {}),
        steps: (payload.steps ?? []).map((step) => ({ title: step.title, state: step.state })),
      },
    ];
  });
  // Agents in terminal view: their imported threads are read only (`@/engine/terminalView`).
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
  return { dp: "agents", agents: [...agents, ...aside], terminals } as const;
}

/** The node of the chat on thread `threadId`, if it has a card. */
const nodeOfThread = (threadId: string) =>
  Object.entries(nodesStore.getState().nodes).find(([id, record]) => !nodesStore.getState().isClosed(id) && terminalOf(record)?.engine?.threadId === threadId)?.[0];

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
  const onMessage = (event: MessageEvent<FromClient>) => {
    if (event.source !== iframe.contentWindow || event.origin !== origin || !event.data?.dpClient) return;
    const message = event.data;
    if (message.ready) {
      frame = { window: iframe.contentWindow!, origin };
      tellClient(themeMessage());
      tellClient(agentsMessage());
    }
    if (typeof message.route === "string") {
      const nodeId = (() => {
        const thread = threadOfPath(message.route, environmentId);
        return thread ? nodeOfThread(thread) : undefined;
      })();
      // The view's chat follows the client's, without a navigation back to it.
      if (nodeId && chatViewStore.getState().nodeId !== nodeId) chatViewStore.setState({ nodeId });
    }
    if (message.terminal && typeof message.terminal.open === "boolean") followDrawer(message.terminal);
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
    agentActivityStore.subscribe(sendAgents),
    // Each sample changes its count; only a changed figure is told.
    agentRamStore.subscribe((state, before) => state.shown !== before.shown && sendAgents()),
    themeStore.subscribe(() => requestAnimationFrame(() => tellClient(themeMessage()))),
  ];
  return () => {
    window.removeEventListener("message", onMessage);
    for (const off of unsubscribe) off();
    frame = null;
  };
}
