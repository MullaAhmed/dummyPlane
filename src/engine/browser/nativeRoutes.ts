/*
 * While the built-in browser is on (Windows), no road opens the engine's tab behind it: the Chat view's client asks the
 * engine for one (`preview.open`: its panel, a link pressed in a chat, "open in browser"), and the app's gate refuses it
 * and opens the address in the chat's own tab instead (`../clientGate.ts`); a tab of the engine's left from before the
 * switch is closed, and its address opened in ours (`moveEngineTabs`). Design: docs/design/native-browser.md.
 */
import type { EngineConnection } from "../connection";
import { chatOfThread } from "../continueAsChat";
import { workplaceOf } from "../workplace";
import { nativeOpen } from "@/ipc/nativeBrowser";
import { nodesStore, terminalOf } from "@/store/nodes";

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
}

export const routes: Routes = {
  async projectOf(threadId) {
    const nodeId = chatOfThread(threadId);
    const cwd = nodeId ? terminalOf(nodesStore.getState().nodes[nodeId])?.cwd : undefined;
    return cwd ? (await workplaceOf(cwd)).project : undefined;
  },
  open: (threadId, projectFolder, url) => nativeOpen(threadId, projectFolder, url, false),
};

/** Opens in the chat's own tab what the page asked the engine to open: a new tab, or its address. False: no chat card. */
export async function openInNative(threadId: string, url: unknown, use: Routes = routes): Promise<boolean> {
  const project = await use.projectOf(threadId);
  if (!project) return false;
  await use.open(threadId, project, openable(url));
  return true;
}

const moved = new Set<string>();

/**
 * The engine's tabs of a chat, left from before the switch: each is closed, and its address opened in the chat's own
 * tab. Once per chat for the app's life. Answers the addresses moved.
 */
export async function moveEngineTabs(connection: Pick<EngineConnection, "call">, threadId: string, projectFolder: string, use: Pick<Routes, "open"> = routes): Promise<string[]> {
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
      await use.open(threadId, projectFolder, url);
    }
  }
  return urls;
}

/** For tests: forget the chats already moved. */
export const resetMoved = () => moved.clear();
