/**
 * Web access: whether the person's browsers may open the Chat view (Settings › Web access), on this PC and, each with a
 * switch of its own, over Wi-Fi and Tailscale. All off until turned on.
 */
import { createStore, useStore } from "zustand";
import { readEveryProject } from "@/engine/cardsAnywhere";
import { answerClientGate } from "@/engine/clientGate";
import type { EngineConnection } from "@/engine/connection";
import { engineLink } from "@/engine/link";
import { connected } from "@/engine/sessions";
import { messages } from "@/i18n";
import { getSetting, setSetting } from "@/ipc/db";
import { onWebAccessTold, webAccessForget, webAccessReach, webAccessStart, webAccessState, webAccessStop, type WebAccess, type Way } from "@/ipc/webAccess";
import { toastError } from "@/lib/errorToast";
import { projectsStore } from "@/store/projects";
import { answerPage, feedPages } from "./feed";
import { webAccessMessages } from "./messages";

const KEY = "webAccess.on";
/** The ways from other devices, and where each one's switch is kept. */
const FAR = { wifi: "webAccess.wifi", tailscale: "webAccess.tailscale" } as const;
export type FarWay = keyof typeof FAR;

const SHUT = { on: false, url: null, problem: null };

interface State {
  access: WebAccess;
  busy: boolean;
  /** The switches being turned on: opening a way takes seconds. */
  turning: readonly Way[];
}

export const webAccessStore = createStore<State>()(() => ({ access: { url: null, wifi: SHUT, tailscale: SHUT, devices: [] }, busy: false, turning: [] }));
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

/** The canvases and the agents of every project, for a page lists the chats of all: one read already is not read again. */
const readProjects = () => void readEveryProject().catch((error: unknown) => console.warn("web access: a project was not read", error));

/** Turns web access on. `stands`: whether the press it is for still does, once the engine is there. */
async function start(stands: () => boolean) {
  // The engine first: the server's session is issued on the one that runs; and the gate answered before a page asks.
  const [connection] = await Promise.all([connected(), answerClientGate()]);
  hearing ??= onWebAccessTold(({ page, message }) => {
    if (page === 0) refreshWebAccess().catch(() => {});
    else answerPage(page, message);
  });
  await hearing;
  if (!stands()) return;
  readProjects();
  const access = await webAccessStart();
  // Turned off meanwhile: what was closed then is closed again.
  show(stands() ? access : await webAccessStop());
  // Another engine came meanwhile, on another port: `installWebAccess` heard of it before there was anything to renew.
  const now = engineLink.connection;
  if (stands() && now && now !== connection) void renew(now);
}

/** The waits between two tries to put web access on a new engine: the last one again from there on. */
const RENEW_WAITS = [1000, 2000, 5000, 15_000, 30_000];

/**
 * Puts web access, which is on, on the engine of `connection`: one started again listens on another port, and the paired
 * browsers' requests would go to the old one. Tried until it is done, turned off, or that engine is gone too.
 */
async function renew(connection: EngineConnection): Promise<void> {
  for (let tries = 0; wanted && engineLink.connection === connection; tries++) {
    try {
      const access = await webAccessStart();
      // Turned off meanwhile: what this opened again is closed again.
      return show(wanted ? access : await webAccessStop());
    } catch (error) {
      console.warn("web access was not put on the new engine", error);
    }
    await new Promise((resolve) => setTimeout(resolve, RENEW_WAITS[Math.min(tries, RENEW_WAITS.length - 1)]));
  }
}

/** What the person left on, at the app's start. The Wi-Fi opens again only on the network they turned it on for. */
async function startAsLeft(stands: () => boolean) {
  await start(stands);
  for (const way of ["wifi", "tailscale"] as const) {
    // Each by itself, as a press is: Tailscale's seconds hold up nothing else.
    if ((await getSetting<unknown>(FAR[way])) === true && stands()) void turn(way, true, async () => show(await webAccessReach(way, true, false)), reachFailed(way, true));
  }
}

const reachFailed = (way: FarWay, on: boolean) => {
  const t = messages(webAccessMessages);
  return t[on ? "reachNotOn" : "reachNotOff"](t.ways[way]);
};

/** The last press on each switch: what an earlier one still brings back does not count any more. */
const presses: Record<Way, number> = { pc: 0, wifi: 0, tailscale: 0 };
/** What the last press on this PC's own switch asked for. */
let wanted = false;

/**
 * One switch turned. Off goes through at once, whatever is still opening, its own way included; on waits for nothing but
 * is pressed once. `run` is told whether its press still stands.
 */
async function turn(way: Way, on: boolean, run: (stands: () => boolean) => Promise<void>, failed: string) {
  if (on && webAccessStore.getState().turning.includes(way)) return;
  const press = ++presses[way];
  if (way === "pc") wanted = on;
  const stands = () => presses[way] === press;
  const turning = (now: boolean) => webAccessStore.setState((s) => ({ turning: [...s.turning.filter((w) => w !== way), ...(now ? [way] : [])] }));
  turning(on);
  try {
    await run(stands);
  } catch (error) {
    if (stands()) toastError(failed, { error });
  } finally {
    if (stands()) turning(false);
  }
}

export const setWebAccess = (on: boolean) =>
  turn(
    "pc",
    on,
    async (stands) => {
      if (on) await start(stands);
      else {
        // What is opening from other devices is called off with it.
        presses.wifi++;
        presses.tailscale++;
        webAccessStore.setState({ turning: [] });
        show(await webAccessStop());
        // Turned on again, it is on this PC alone: reaching further is always a press of its own.
        for (const key of Object.values(FAR)) await setSetting(key, false);
      }
      if (stands()) await setSetting(KEY, on);
    },
    messages(webAccessMessages)[on ? "notOn" : "notOff"],
  );

/** Wi-Fi or Tailscale, by the person's press. Pressed on again on another network, the Wi-Fi is allowed on that one. */
export const setReach = (way: FarWay, on: boolean) =>
  turn(
    way,
    on,
    async (stands) => {
      show(await webAccessReach(way, on, true));
      if (stands()) await setSetting(FAR[way], on);
    },
    reachFailed(way, on),
  );

export const forgetBrowser = async (id: string) => {
  if (webAccessStore.getState().busy) return;
  webAccessStore.setState({ busy: true });
  try {
    show(await webAccessForget(id));
  } catch (error) {
    toastError(messages(webAccessMessages).notRemoved, { error });
  } finally {
    webAccessStore.setState({ busy: false });
  }
};

/** For the app's life: on again at its start when the person left it on, and on the new engine when that restarts. */
export function installWebAccess(): void {
  getSetting<unknown>(KEY).then(
    (on) => (on === true ? turn("pc", true, startAsLeft, messages(webAccessMessages).notOn) : undefined),
    (error: unknown) => console.warn("web access setting not read", error),
  );
  let seen = engineLink.connection;
  engineLink.onChange(() => {
    const now = engineLink.connection;
    if (!now || now === seen) return;
    seen = now;
    if (webAccessStore.getState().access.url) void renew(now);
  });
  projectsStore.subscribe((state, before) => {
    if (state.projects !== before.projects && webAccessStore.getState().access.url) readProjects();
  });
}
