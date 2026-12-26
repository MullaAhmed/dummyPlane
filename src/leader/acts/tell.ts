import { agentChanged, type UndoOutcome } from "@/agents/agentChanges";
import type { Browser } from "./run";

/** What a browser did, and to what. */
export interface Deed {
  workspaceId: string;
  nodeId?: string;
  /** The thing, by its own name. */
  what: string;
  /** What was done to it, a few words that follow the browser's name. */
  did: string;
  undo?: () => UndoOutcome | Promise<UndoOutcome>;
}

/**
 * Says in the window what a browser had it do, as it says what an agent changed: a toast, with its Undo where there is one,
 * and a line in the notifications, where someone who was not at the PC finds it.
 */
export const tellDone = (browser: Browser, { workspaceId, nodeId, what, did, undo }: Deed): void =>
  agentChanged({ agentId: `browser:${browser.id}`, workspaceId, ...(nodeId ? { nodeId } : {}), text: { who: browser.name, what, did }, ...(undo ? { undo } : {}) });
