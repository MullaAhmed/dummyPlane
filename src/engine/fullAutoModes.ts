/**
 * Tells Rust what the app sees of its agents, for Full auto (src-tauri/src/agents/full_auto.rs), so that a session that
 * claims auto in its hook is never enough:
 * - `chats`: each launched chat's thread and whether it runs in auto, as the engine reports it (with a stricter mode
 *   picked and not sent yet);
 * - `lines`: each agent whose whole line of parents (spawn_agent's) runs in auto, a chat in auto or a terminal in Work,
 *   and that is no Decider, Fleet nor Manager. A child never gets more than its parent; a parent the canvas no longer
 *   has counts as asking.
 * - `busy`: the folders agents are at work in (working or waiting), which no other agent deletes under Full auto;
 * - `atWork`: those agents, by node and name: nor a scratch folder one of them uses.
 * Sent whole, once per change, and noted as told only once Rust took it.
 */
import { fullAutoScopes } from "@/ipc/fullAuto";
import type { NodeRecord } from "@/store/nodes";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore, sessionOf } from "@/store/nodes";
import { atWork } from "@/worktrees/agentsFolder";
import { ceilingOf } from "./chatMode";
import { chatStore } from "./chatStore";
import { shellStore } from "./roster";

export interface Scopes {
  chats: Record<string, boolean>;
  lines: Record<string, boolean>;
  /** The folders agents are at work in now: no other agent's delete under Full auto takes one. */
  busy: string[];
  /** Those agents: a scratch folder one of them uses is not another's to delete. */
  atWork: ReturnType<typeof atWork>;
}

/** Whether one agent, alone, runs unasked in a mode Full auto may take, and keeps no rule of its own. */
function selfInAuto(nodeId: string, record: NodeRecord | undefined): boolean {
  const payload = sessionOf(record);
  if (!record || record.kind !== "terminal" || !payload) return false;
  if (payload.role || payload.decider) return false;
  if (payload.engine) return ceilingOf(nodeId) === "auto";
  if (payload.chatAside) return payload.chatAside.mode === "auto";
  return payload.permission === "work";
}

/** What Rust is told, as the canvas stands. */
export function scopes(): Scopes {
  const { nodes } = nodesStore.getState();
  const chats: Record<string, boolean> = {};
  const lines: Record<string, boolean> = {};
  const lineOf = (nodeId: string, seen: Set<string>): boolean => {
    if (nodeId in lines) return lines[nodeId]!;
    // A loop of parents is no line in auto.
    if (seen.has(nodeId)) return false;
    seen.add(nodeId);
    const record = nodes[nodeId];
    const parent = sessionOf(record)?.spawnedBy;
    const ok = selfInAuto(nodeId, record) && (parent === undefined || lineOf(parent, seen));
    lines[nodeId] = ok;
    return ok;
  };
  const activities = agentActivityStore.getState().activities;
  const busy = new Set<string>();
  for (const [nodeId, record] of Object.entries(nodes)) {
    const payload = sessionOf(record);
    const threadId = payload?.engine?.threadId;
    if (threadId) chats[threadId] = ceilingOf(nodeId) === "auto";
    lineOf(nodeId, new Set());
    const activity = activities[nodeId]?.activity;
    if (payload?.cwd && (activity === "working" || activity === "waiting")) busy.add(payload.cwd);
  }
  return { chats, lines, busy: [...busy].sort(), atWork: atWork() };
}

let told = "";

/** Sends the scopes when they changed since Rust last took them; returns whether it sent. */
export async function sendChanged(send: (scopes: Scopes) => Promise<unknown> = (next) => fullAutoScopes(next.chats, next.lines, next.busy, next.atWork)): Promise<boolean> {
  const next = scopes();
  const key = JSON.stringify(next);
  if (key === told) return false;
  try {
    await send(next);
    told = key;
    return true;
  } catch {
    // Not taken: sent again at the next change.
    return false;
  }
}

/** For a test: nothing told yet. */
export const forgetTold = () => {
  told = "";
};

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
      void sendChanged();
    });
  };
  nodesStore.subscribe(soon);
  chatStore.subscribe(soon);
  shellStore.subscribe(soon);
  agentActivityStore.subscribe(soon);
  soon();
}
