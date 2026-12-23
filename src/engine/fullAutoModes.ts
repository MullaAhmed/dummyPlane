/**
 * Tells Rust the mode each launched chat runs in, as the engine reports it (with a stricter one picked and not sent yet):
 * Full auto applies to a chat only where this says auto (src-tauri/src/agents/full_auto.rs), so a session that claims
 * auto in its hook is not enough. Sent once per change; a chat whose mode is not read yet counts as asking.
 */
import { engineChatMode } from "@/ipc/fullAuto";
import { nodesStore, sessionOf } from "@/store/nodes";
import { ceilingOf } from "./chatMode";
import { chatStore } from "./chatStore";
import { shellStore } from "./roster";

/** What was last told of each thread. */
const told = new Map<string, string>();

/** Each launched chat's thread and the mode it runs in now. */
export function chatModes(): Map<string, string> {
  const modes = new Map<string, string>();
  for (const [nodeId, record] of Object.entries(nodesStore.getState().nodes)) {
    const threadId = sessionOf(record)?.engine?.threadId;
    if (threadId) modes.set(threadId, ceilingOf(nodeId));
  }
  return modes;
}

/** Sends what changed since the last time; returns what was sent. */
export function sendChanged(send: (threadId: string, mode: string) => unknown = (threadId, mode) => void engineChatMode(threadId, mode).catch(() => undefined)): [string, string][] {
  const sent: [string, string][] = [];
  for (const [threadId, mode] of chatModes()) {
    if (told.get(threadId) === mode) continue;
    told.set(threadId, mode);
    send(threadId, mode);
    sent.push([threadId, mode]);
  }
  return sent;
}

/** For a test: nothing told yet. */
export const forgetTold = () => told.clear();

let installed = false;

export function installFullAutoModes(): void {
  if (installed) return;
  installed = true;
  let queued = false;
  const soon = () => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      sendChanged();
    });
  };
  nodesStore.subscribe(soon);
  chatStore.subscribe(soon);
  shellStore.subscribe(soon);
  soon();
}
