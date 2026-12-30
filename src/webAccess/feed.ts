/**
 * What the Chat view's pages in the person's browsers are told, and what they ask: the app's side of `t3/remote.ts`. The
 * messages are those the app's own frame gets (`@/chat/client/bridge.ts`); a page in a browser moves nothing on this
 * PC's screen: a closed chat opened there gets its card back without the app's view going to it.
 */
import { canvasAgentsStore } from "@/agents/canvasAgents";
import { fullAutoLinesStore } from "@/agents/fullAutoLines";
import { themeStore } from "@/app/theme";
import { answerAsk, onAsks } from "@/chat/client/asks";
import { pickModel, sayModels } from "@/chat/client/models";
import { onModes, pickMode } from "@/chat/client/modes";
import { hearThread } from "@/chat/client/needs";
import { isNewChat, sayStarts } from "@/chat/client/starts";
import { agentsMessage, bringBack, goBack, handedMessage, maySend, nodeOfThread, themeMessage, wordsMessage } from "@/chat/client/bridge";
import { backendStore } from "@/engine/browser/backend";
import { keepOpenProject } from "@/engine/openProject";
import { groundStore } from "@/app/ground";
import { webAccessSay } from "@/ipc/webAccess";
import { agentActivityStore } from "@/store/agentActivity";
import { terminalStatusStore } from "@/store/terminalStatus";
import { nodesStore } from "@/store/nodes";
import { projectsStore } from "@/store/projects";
import { workspacesStore } from "@/store/workspaces";
import { browserGround } from "./ground";
import { forgetPages, notePageThread } from "./pageThreads";

const SETTLE_MS = 400;

/** The thread a route of the client's names: `/<environment>/<thread>`. */
function threadOf(route: string): string | undefined {
  const parts = route.split("/").filter(Boolean);
  if (parts.length !== 2) return undefined;
  try {
    return decodeURIComponent(parts[1]);
  } catch {
    return undefined;
  }
}

const failed = (error: unknown) => console.warn("web access: a page was not told", error);

/**
 * From the first page that speaks to the end of web access, the project open on this PC is in the pages' list. The window
 * makes it, whatever the page said: a page names no folder.
 */
let unkeep: (() => void) | undefined;
/** What a new chat starts on, said to every page while web access is on. */
let starts: ReturnType<typeof sayStarts> | undefined;

/** A page's question, answered to it alone. */
export function answerPage(page: number, message: unknown): void {
  if (!message || typeof message !== "object") return;
  unkeep ??= keepOpenProject();
  const asked = message as { route?: unknown; who?: unknown; back?: unknown; asked?: unknown; mode?: unknown; model?: unknown; maySend?: unknown };
  if (asked.who !== undefined) webAccessSay(handedMessage(asked.who), page).catch(failed);
  if (typeof asked.back === "string") void goBack(asked.back);
  if (asked.mode !== undefined) void pickMode(asked.mode, true).then((answer) => answer && webAccessSay(answer, page).catch(failed));
  if (asked.model !== undefined) void pickModel(asked.model).then((answer) => answer && webAccessSay(answer, page).catch(failed));
  if (asked.asked !== undefined) void answerAsk(asked.asked, nodeOfThread).then((not) => not && webAccessSay(not, page).catch(failed));
  if (asked.maySend !== undefined) void maySend(asked.maySend).then((said) => said && webAccessSay(said, page).catch(failed));
  if (typeof asked.route === "string") {
    if (isNewChat(asked.route)) starts?.again();
    const threadId = threadOf(asked.route);
    notePageThread(page, threadId);
    if (threadId && nodeOfThread(threadId)) hearThread(threadId);
    else if (threadId) void bringBack(threadId, false).then(() => hearThread(threadId));
  }
}

/** Tells the pages the agents and the colours, now and as they change. Returns the end of it. */
export function feedPages(): () => void {
  // The built-in browser is a window of this PC's, laid over the app's own frame: never shown in a page, which is told that it
  // is on, as the engine's browser then answers nobody.
  const sayBrowser = () => void webAccessSay({ dp: "browser", native: false, onPc: backendStore.getState().native === true }).catch(failed);
  // The look, as the window's page is told it, and the background for the browser to draw (`./ground.ts`): after the
  // colours, so a picture's inks are there when it comes. Told anew once the root has taken a change.
  const sayLook = () => {
    for (const message of [themeMessage(), browserGround()]) webAccessSay(message).catch(failed);
  };
  const sayLookSoon = () => void requestAnimationFrame(sayLook);
  for (const message of [themeMessage(), browserGround(), wordsMessage()]) webAccessSay(message).catch(failed);
  sayBrowser();
  // Its model and effort: in a browser it asks first whatever the project allows (t3/newMode.ts).
  starts = sayStarts((message) => void webAccessSay(message).catch(failed));
  let last = "";
  let queued: ReturnType<typeof setTimeout> | undefined;
  const sayAgents = () => {
    queued = undefined;
    const message = agentsMessage();
    const text = JSON.stringify(message);
    if (text === last) return;
    last = text;
    webAccessSay(message).catch(failed);
  };
  const queue = () => void (queued ??= setTimeout(sayAgents, SETTLE_MS));
  sayAgents();
  const off = [
    nodesStore.subscribe(queue),
    workspacesStore.subscribe((state, before) => (state.workspaces !== before.workspaces || state.held !== before.held || state.projectId !== before.projectId) && queue()),
    projectsStore.subscribe((state, before) => state.projects !== before.projects && queue()),
    canvasAgentsStore.subscribe(queue),
    agentActivityStore.subscribe(queue),
    terminalStatusStore.subscribe(queue),
    fullAutoLinesStore.subscribe(queue),
    onAsks(queue),
    backendStore.subscribe((state, before) => state.native !== before.native && sayBrowser()),
    onModes(queue),
    sayModels((message) => void webAccessSay(message).catch(failed), queue),
    themeStore.subscribe(sayLookSoon),
    groundStore.subscribe(sayLookSoon),
  ];
  return () => {
    clearTimeout(queued);
    for (const end of off) end();
    starts?.end();
    starts = undefined;
    forgetPages();
    unkeep?.();
    unkeep = undefined;
  };
}
