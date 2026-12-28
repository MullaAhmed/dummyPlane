/*
 * While the built-in browser is on (Windows), no road opens the engine's tab behind it: the Chat view's client asks the
 * engine for one (`preview.open`: its panel, a link pressed in a chat, "open in browser"), and the app's gate refuses it
 * and opens the address in the chat's own tab instead (`../clientGate.ts`); a tab of the engine's left from before the
 * switch is closed, and its address opened in ours (`moveEngineTabs`). Design: docs/design/native-browser.md.
 */
import type { EngineConnection } from "../connection";
import { chatOfThread } from "../continueAsChat";
import { workplaceOf } from "../workplace";
import { createStore } from "zustand/vanilla";
import { nativeOpen, nativeTabs } from "@/ipc/nativeBrowser";
import { nodesStore, terminalOf } from "@/store/nodes";

/**
 * Addresses the chat's page wished to open, waiting for the person's click (`ChatBrowser`): a page's wish, or an engine
 * tab left from before, is never loaded by itself in the person's profile, with their sign-ins. By chat, newest last.
 */
export const previewOffers = createStore<{ offers: Record<string, string[]> }>()(() => ({ offers: {} }));
const MOST_OFFERS = 5;

function offer(threadId: string, url: string) {
  previewOffers.setState(({ offers }) => {
    const was = (offers[threadId] ?? []).filter((u) => u !== url);
    return { offers: { ...offers, [threadId]: [...was, url].slice(-MOST_OFFERS) } };
  });
}

/** The person opened, or put away, an address offered. */
export function takeOffer(threadId: string, url: string) {
  previewOffers.setState(({ offers }) => ({ offers: { ...offers, [threadId]: (offers[threadId] ?? []).filter((u) => u !== url) } }));
}

/** An address the built-in browser opens for a page's wish: http and https alone. */
export function openable(url: unknown): string | undefined {
  if (typeof url !== "string" || url.length > 8_192) return undefined;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.toString() : undefined;
  } catch {
    return undefined;
  }
}

export interface Routes {
  /** The project folder of the chat on `threadId`, if it has a card. */
  projectOf(threadId: string): Promise<string | undefined>;
  open(threadId: string, projectFolder: string, url?: string): Promise<unknown>;
  /** The tabs the chat has now. */
  tabs(threadId: string): Promise<readonly unknown[]>;
}

export const routes: Routes = {
  async projectOf(threadId) {
    const nodeId = chatOfThread(threadId);
    const cwd = nodeId ? terminalOf(nodesStore.getState().nodes[nodeId])?.cwd : undefined;
    return cwd ? (await workplaceOf(cwd)).project : undefined;
  },
  open: (threadId, projectFolder, url) => nativeOpen(threadId, projectFolder, url, false),
  tabs: nativeTabs,
};

/** The first tabs being opened, by chat: presses that come before one is there open no second one. */
const opening = new Map<string, Promise<void>>();

/** A blank tab for a chat that has none: with one, the browser shows as it stands, and its own strip opens more. */
function firstTab(threadId: string, project: string, use: Routes): Promise<void> {
  const held = opening.get(threadId);
  if (held) return held;
  const first = (async () => {
    if ((await use.tabs(threadId)).length === 0) await use.open(threadId, project, undefined);
  })().finally(() => opening.delete(threadId));
  opening.set(threadId, first);
  return first;
}

/**
 * What the page asked the engine to open: an address is offered to the person, who opens it with a click (`previewOffers`);
 * with no address, a chat without a tab gets a blank one at once (it loads nothing). False: no chat card.
 */
export async function openInNative(threadId: string, url: unknown, use: Routes = routes): Promise<boolean> {
  const project = await use.projectOf(threadId);
  if (!project) return false;
  const address = openable(url);
  if (address && address !== "about:blank") offer(threadId, address);
  else await firstTab(threadId, project, use);
  return true;
}

const moved = new Set<string>();

/**
 * The engine's tabs of a chat, left from before the switch: each is closed, and its address offered to the person
 * (`previewOffers`). Once per chat for the app's life. Answers the addresses moved.
 */
export async function moveEngineTabs(connection: Pick<EngineConnection, "call">, threadId: string, _projectFolder: string): Promise<string[]> {
  if (moved.has(threadId)) return [];
  moved.add(threadId);
  const list = (await connection.call("preview.list", { threadId })) as { sessions?: { threadId?: string; tabId?: string; navStatus?: { url?: unknown } }[] } | undefined;
  const urls: string[] = [];
  for (const tab of list?.sessions ?? []) {
    if (!tab.tabId || (tab.threadId ?? threadId) !== threadId) continue;
    try {
      await connection.call("preview.close", { threadId, tabId: tab.tabId });
    } catch (error) {
      console.warn("an engine tab left from before the built-in browser was not closed", threadId, tab.tabId, error);
      continue;
    }
    const url = openable(tab.navStatus?.url);
    if (url && url !== "about:blank") {
      urls.push(url);
      offer(threadId, url);
    }
  }
  return urls;
}

/** For tests: forget the chats already moved. */
export const resetMoved = () => moved.clear();
