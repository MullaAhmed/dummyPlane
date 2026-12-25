import { createStore } from "zustand";
import { engineStart } from "@/ipc/engine";
import { nodesStore, sessionOf } from "@/store/nodes";
import { canvasAgentsStore, withUnreadAgents } from "@/agents/canvasAgents";
import { approvalLine, forgetChat, reflectChat, type ChatAgentState } from "./agentState";
import { noteChats } from "./early";
import { closeTabsOf, isWholeList, removedThread } from "./browser/leftTabs";
import { chatStore } from "./chatStore";
import { sameFolder } from "./engine";
import { keepFields } from "./keptFields";
import { followStream } from "./follow";
import { engineLink } from "./link";
import { isSettled } from "./reducer";
import { applyShellItem, emptyShell, type ChatRow, type Shell } from "./shell";
import type { EngineLink } from "./supervisor";

/** The engine's list as it stands, for whatever shows or sorts chats (part 2 and on). Fed while `installRoster` runs. */
export const shellStore = createStore<{ shell: Shell }>()(() => ({ shell: emptyShell }));

/** Set once a list of chats was shown: it is fed from then on, whatever the canvas holds. */
const listShown = createStore<{ shown: boolean }>()(() => ({ shown: false }));

/**
 * Call when a list of chats is shown: it is read even with no chat on the canvas. Only from an engine already on this
 * PC: looking at a list must not download one, and without it there is no chat to list.
 */
export async function wantChatList(): Promise<void> {
  if (listShown.getState().shown) return;
  try {
    if (engineLink.link.phase === "off") await engineStart();
    listShown.setState({ shown: true });
  } catch (error) {
    console.warn("no engine to list the chats of", error);
  }
}

/** The engine's project of the folder `cwd`, as its list has it: looked up, never made (`ensureProject` makes one). */
export function projectOfFolder(cwd: string): string | null {
  return Object.values(shellStore.getState().shell.projects).find((project) => sameFolder(project.workspaceRoot, cwd))?.id ?? null;
}

const NOTHING: ChatAgentState = { status: null, activity: null };
const STOPPED: ChatAgentState = { status: "stopped", activity: null };

/**
 * Where a chat nobody opened stands, as any agent: from its row in the engine's list. `row` is undefined for a chat not
 * launched yet, once the list came (`listed`).
 */
export function rowAgentState(link: EngineLink, listed: boolean, row: ChatRow | undefined): ChatAgentState {
  if (link.phase === "blocked" || (link.phase === "waiting" && link.error !== null)) return STOPPED;
  if (!listed) return NOTHING;
  if (row?.pendingRequest) return { status: "running", activity: { activity: "waiting", message: approvalLine({ ...row.pendingRequest, status: "pending" }) } };
  if (row?.status === "failed") return { status: "running", activity: { activity: "idle", failed: row.lastError ?? "" } };
  // The list says that a stop was asked for, not who asked: Interrupted until the chat is read, and no news.
  if (row?.status === "interrupted") return { status: "running", activity: { activity: "idle", interrupted: true, ...(row.stopAsked ? { stop: "someone" as const } : {}) } };
  const working = row !== undefined && row.status !== "idle" && !isSettled(row.status);
  return { status: "running", activity: { activity: working ? "working" : "idle" } };
}

/** An opened chat says its state itself, and knows more than its row: from the moment it is past its first connecting. */
function speaksForItself(nodeId: string): boolean {
  const link = chatStore.getState().links[nodeId];
  return link !== undefined && link.state !== "connecting" && link.state !== "getting";
}

/** The chats of the canvases, those not read included (`@/agents/canvasAgents`): each node's thread. */
function chatsHere(): [nodeId: string, threadId: string][] {
  return Object.entries(withUnreadAgents(nodesStore.getState().nodes, canvasAgentsStore.getState().byProject)).flatMap(([id, record]) => {
    const threadId = sessionOf(record)?.engine?.threadId;
    return threadId ? [[id, threadId] as [string, string]] : [];
  });
}

/**
 * Tells the state of every chat of the canvas to the stores any agent is read from, whether its node was ever shown: a
 * chat reads right in the lists from the moment its project opens. The engine is wanted as soon as there is one chat, or
 * a list of them is shown (`wantChatList`).
 * A chat opened here says more itself (`./chatSession.ts`), and is left to it. Returns what stops it.
 */
export function installRoster(): () => void {
  let shell: Shell = emptyShell;
  let unfollow: (() => void) | undefined;
  const told = new Set<string>();

  const follow = () => {
    unfollow?.();
    unfollow = followStream(engineLink, {
      tag: "orchestration.subscribeShell",
      // The fields that changed, not the chat's whole row each time: with ten chats at work, 145 KB of news became 33.
      payload: () => ({ acceptShellDeltas: true }),
      onValue: (item) => {
        const before = shell;
        shell = applyShellItem(shell, item);
        if (shell !== before) shellStore.setState({ shell });
        // A chat archived or deleted: its browser tabs go with it (`./browser/leftTabs.ts`). The list read again whole
        // (the link was down, or something was missed) says so by leaving out a chat it had.
        const removed = removedThread(item);
        const gone = removed ? [removed] : isWholeList(item) ? Object.keys(before.rows).filter((id) => !(id in shell.rows)) : [];
        const on = engineLink.connection;
        if (on) for (const id of gone) void closeTabsOf(on, id).catch((error: unknown) => console.warn("a gone chat's tabs were not read", id, error));
        // Something was missed: the list is read again, whole.
        if (shell.missed && !before.missed) follow();
        else if (shell.rows !== before.rows || before.sequence < 0) tell();
      },
      onRefused: (error) => console.warn("the engine's list of chats was refused", error),
      onBroken: (error) => console.warn("the engine's list of chats keeps breaking", error),
    });
  };

  const tell = () => {
    const chats = chatsHere();
    const ids = new Set(chats.map(([id]) => id));
    for (const id of told) {
      if (ids.has(id)) continue;
      told.delete(id);
      forgetChat(id);
    }
    for (const [id, threadId] of chats) {
      told.add(id);
      if (speaksForItself(id)) continue;
      const state = rowAgentState(engineLink.link, shell.sequence >= 0, shell.rows[threadId]);
      if (state.status !== null) reflectChat(id, state);
    }
    // Before the canvases were read there is nobody to count.
    if (Object.keys(nodesStore.getState().nodes).length > 0) noteChats(chats.length > 0);
    if ((chats.length > 0 || listShown.getState().shown) && !unfollow) {
      follow();
      engineLink.want();
    }
  };

  const unhear = [
    engineLink.onChange(tell),
    listShown.subscribe(tell),
    canvasAgentsStore.subscribe(tell),
    nodesStore.subscribe((state, before) => {
      if (state.nodes !== before.nodes) tell();
    }),
  ];
  tell();
  // What was being written when the app last ended comes back with its chats.
  const forget = typeof localStorage === "undefined" ? undefined : keepFields(localStorage);
  return () => {
    forget?.();
    for (const stop of unhear) stop();
    unfollow?.();
    shellStore.setState({ shell: emptyShell });
    listShown.setState({ shown: false });
  };
}
