/** Web access: whether the person's browsers on this PC may open the Chat view (Settings › Web access). Off until turned on. */
import { createStore, useStore } from "zustand";
import { loadScene } from "@/canvas/sceneCache";
import { answerClientGate } from "@/engine/clientGate";
import { engineLink } from "@/engine/link";
import { connected } from "@/engine/sessions";
import { messages } from "@/i18n";
import { getSetting, setSetting } from "@/ipc/db";
import { onWebAccessTold, webAccessForget, webAccessStart, webAccessState, webAccessStop, type WebAccess } from "@/ipc/webAccess";
import { toastError } from "@/lib/errorToast";
import { isCanvas, workspacesStore } from "@/store/workspaces";
import { answerPage, feedPages } from "./feed";
import { webAccessMessages } from "./messages";

const KEY = "webAccess.on";

interface State {
  access: WebAccess;
  busy: boolean;
}

export const webAccessStore = createStore<State>()(() => ({ access: { url: null, devices: [] }, busy: false }));
export const useWebAccess = <T>(pick: (state: State) => T): T => useStore(webAccessStore, pick);

let unfeed: (() => void) | null = null;
let hearing: Promise<unknown> | undefined;

function show(access: WebAccess) {
  webAccessStore.setState({ access });
  if (access.url && !unfeed) unfeed = feedPages();
  if (!access.url && unfeed) {
    unfeed();
    unfeed = null;
  }
}

export const refreshWebAccess = () => webAccessState().then(show);

/** Every canvas of the project: its chats are listed in the page, those of a tab not opened yet too. */
function readCanvases() {
  for (const workspace of workspacesStore.getState().workspaces.filter(isCanvas)) loadScene(workspace.id).catch((error: unknown) => console.warn("a canvas could not be read", error));
}

async function start() {
  // The engine first: the server's session is issued on the one that runs; and the gate answered before a page asks.
  await Promise.all([connected(), answerClientGate()]);
  hearing ??= onWebAccessTold(({ page, message }) => {
    if (page === 0) refreshWebAccess().catch(() => {});
    else answerPage(page, message);
  });
  await hearing;
  readCanvases();
  show(await webAccessStart());
}

/** One change at a time: a second press while one goes on does nothing. */
async function change(run: () => Promise<void>, failed: string) {
  if (webAccessStore.getState().busy) return;
  webAccessStore.setState({ busy: true });
  try {
    await run();
  } catch (error) {
    toastError(failed, { error });
  } finally {
    webAccessStore.setState({ busy: false });
  }
}

export const setWebAccess = (on: boolean) =>
  change(async () => {
    if (on) await start();
    else show(await webAccessStop());
    await setSetting(KEY, on);
  }, messages(webAccessMessages)[on ? "notOn" : "notOff"]);

export const forgetBrowser = (id: string) => change(async () => show(await webAccessForget(id)), messages(webAccessMessages).notRemoved);

/** For the app's life: on again at its start when the person left it on, and on the new engine when that restarts. */
export function installWebAccess(): void {
  getSetting<unknown>(KEY).then(
    (on) => (on === true ? change(start, messages(webAccessMessages).notOn) : undefined),
    (error: unknown) => console.warn("web access setting not read", error),
  );
  let seen = engineLink.connection;
  engineLink.onChange(() => {
    const now = engineLink.connection;
    if (!now || now === seen) return;
    seen = now;
    if (webAccessStore.getState().access.url) webAccessStart().then(show, (error: unknown) => console.warn("web access was not put on the new engine", error));
  });
  workspacesStore.subscribe((state, before) => {
    if (state.workspaces !== before.workspaces && webAccessStore.getState().access.url) readCanvases();
  });
}
