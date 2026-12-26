/**
 * What this browser looks at, which is its own: its project, its canvas and its page, whatever the window shows. It is in the
 * address, so that a reload, a bookmark or a second tab keeps it: `/app/<project>/<canvas>`, or `code`, `changes`,
 * `memory`, `settings` or `chats` in the canvas's place (`chats/<thread>` for one chat). `/app/<project>/<canvas>/<node>` is a
 * terminal of that canvas opened large.
 */
import { createStore, useStore } from "zustand";
import type { Place } from "./doc";

export const PAGES = ["code", "changes", "memory", "chats", "settings"] as const;
export type PageName = (typeof PAGES)[number];

export interface Route {
  projectId: string | null;
  /** The canvas last looked at: what "Canvas" goes back to, and what stands under the chats. */
  canvasId: string | null;
  /** What covers it, if something does. */
  page: PageName | null;
  threadId: string | null;
  /** The agent whose terminal is opened large over the canvas; none when left out. */
  terminalId?: string;
}

const ROOT = "/app";
const NOWHERE: Route = { projectId: null, canvasId: null, page: null, threadId: null };
export const routeStore = createStore<Route>()(() => NOWHERE);
export const useRoute = <T>(pick: (route: Route) => T): T => useStore(routeStore, pick);

const isPage = (name: string | undefined): name is PageName => (PAGES as readonly string[]).includes(name ?? "");

export function readPath(path: string): Route {
  const [root, projectId, second, third] = path.split("/").slice(1).map((part) => {
    try {
      return decodeURIComponent(part);
    } catch {
      return "";
    }
  });
  if (`/${root}` !== ROOT || !projectId) return NOWHERE;
  if (isPage(second)) return { projectId, canvasId: null, page: second, threadId: second === "chats" && third ? third : null };
  return { projectId, canvasId: second || null, page: null, threadId: null, ...(second && third ? { terminalId: third } : {}) };
}

export function pathOf({ projectId, canvasId, page, threadId, terminalId }: Route): string {
  const parts = [projectId, page ?? canvasId, page === "chats" ? threadId : page === null && canvasId ? terminalId : null].filter((part): part is string => typeof part === "string");
  return [ROOT, ...parts.map(encodeURIComponent)].join("/") + (parts.length === 0 ? "/" : "");
}

/** The canvas this browser last had open in each project, and its last project: this browser's own, kept by it alone. */
const LAST_KEY = "dp.app.last";
interface Last {
  project?: string;
  canvases: Record<string, string>;
}
function readLast(): Last {
  try {
    const raw = JSON.parse(localStorage.getItem(LAST_KEY) ?? "null") as Partial<Last> | null;
    return { ...(typeof raw?.project === "string" ? { project: raw.project } : {}), canvases: typeof raw?.canvases === "object" && raw.canvases !== null ? raw.canvases : {} };
  } catch {
    return { canvases: {} };
  }
}
function keepLast({ projectId, canvasId }: Route) {
  if (!projectId) return;
  const last = readLast();
  try {
    localStorage.setItem(LAST_KEY, JSON.stringify({ project: projectId, canvases: canvasId ? { ...last.canvases, [projectId]: canvasId } : last.canvases }));
  } catch {
    // No storage: the next visit opens on the first project.
  }
}

export const canvasesIn = (place: Place | undefined) => place?.tabs.filter((tab) => tab.kind === "canvas") ?? [];

/** `route` held to what is there: a project or a canvas that is gone gives way to the last one looked at, then to the first. */
export function heldTo(places: readonly Place[], route: Route): Route {
  const last = readLast();
  const there = places.filter((place) => !place.missing);
  const place = there.find((one) => one.id === route.projectId) ?? there.find((one) => one.id === last.project) ?? there[0];
  if (!place) return NOWHERE;
  const same = place.id === route.projectId;
  const canvases = canvasesIn(place);
  const canvas = canvases.find((one) => same && one.id === route.canvasId) ?? canvases.find((one) => one.id === last.canvases[place.id]) ?? canvases[0];
  return { projectId: place.id, canvasId: canvas?.id ?? null, page: same ? route.page : null, threadId: same ? route.threadId : null, ...(same && route.terminalId && canvas?.id === route.canvasId ? { terminalId: route.terminalId } : {}) };
}

const sameRoute = (a: Route, b: Route) => a.projectId === b.projectId && a.canvasId === b.canvasId && a.page === b.page && a.threadId === b.threadId && a.terminalId === b.terminalId;

/** Goes there, a chat and a large terminal left unless they are named, as a step the browser's Back undoes; `replace` when the page itself corrects its address. */
export function go(change: Partial<Route>, { replace = false } = {}) {
  const now = routeStore.getState();
  const next = { ...now, threadId: null, terminalId: undefined, ...change };
  if (!sameRoute(now, next)) routeStore.setState(next, true);
  keepLast(next);
  const path = pathOf(next);
  if (path !== location.pathname) history[replace ? "replaceState" : "pushState"](null, "", path);
}

/** Reads the address, and follows Back and Forward. */
export function startRoute(places: () => readonly Place[] | null): () => void {
  const read = () => {
    const route = readPath(location.pathname);
    const known = places();
    routeStore.setState(known ? heldTo(known, route) : route, true);
  };
  read();
  window.addEventListener("popstate", read);
  return () => window.removeEventListener("popstate", read);
}
