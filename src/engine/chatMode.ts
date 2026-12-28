/**
 * How a chat asks before it acts. A launched chat's mode is its thread's; the node's copy serves until its launch. A
 * person picks it (`./chatModePicker.ts`); a sub-agent's is never looser than its parent's (`stricter`).
 */
import { nodesStore, sessionOf } from "@/store/nodes";
import type { ChatMode } from "@/nodes/types";
import { chatOf } from "./chatStore";
import type { Raw } from "./reducer";
import { shellStore } from "./roster";

/** Strictest first: a plan writes nothing, `asks` asks, `edits` writes files unasked, `auto` judges by itself. */
const MODES: readonly ChatMode[] = ["plan", "asks", "edits", "auto"];

export const stricter = (a: ChatMode, b: ChatMode): ChatMode => MODES[Math.min(MODES.indexOf(a), MODES.indexOf(b))];

/** The mode as the engine takes it: never full access. */
export function modeSettings(mode: ChatMode = "asks") {
  const runtimeMode = mode === "edits" ? "auto-accept-edits" : mode === "auto" ? "auto" : "approval-required";
  return { runtimeMode, interactionMode: mode === "plan" ? "plan" : "default" } as const;
}

/** A thread's mode, as the engine says it; undefined for one that says none. Full access, never given here, reads as auto. */
export function modeOfThread(thread: Raw | null | undefined): ChatMode | undefined {
  if (!thread) return undefined;
  if (thread.interactionMode === "plan") return "plan";
  switch (thread.runtimeMode) {
    case "approval-required":
      return "asks";
    case "auto-accept-edits":
      return "edits";
    case "auto":
    case "full-access":
      return "auto";
    default:
      return undefined;
  }
}

/** The mode picked for chat `nodeId` while it worked, which it takes once it rests. */
export const nextChatModeOf = (nodeId: string): ChatMode | undefined => sessionOf(nodesStore.getState().nodes[nodeId])?.engine?.next;

/** What a sub-agent of chat `nodeId` may have: the stricter of its mode and the one that comes. */
export function ceilingOf(nodeId: string): ChatMode {
  const next = nextChatModeOf(nodeId);
  return next ? stricter(chatModeOf(nodeId), next) : chatModeOf(nodeId);
}

/** What the engine says launched chat `nodeId` runs in; undefined before its thread was read. */
export function threadModeOf(nodeId: string): ChatMode | undefined {
  const threadId = sessionOf(nodesStore.getState().nodes[nodeId])?.engine?.threadId ?? "";
  return modeOfThread(chatOf(nodeId).records.thread) ?? modeOfThread(shellStore.getState().shell.records[threadId]);
}

/** The mode chat `nodeId` runs in, for its card and its picker. */
export function chatModeOf(nodeId: string): ChatMode {
  const payload = sessionOf(nodesStore.getState().nodes[nodeId]);
  const engine = payload?.engine;
  // In terminal view, its chat's saved mode: what its CLI runs in (`@/nodes/terminalView`).
  if (!engine) return payload?.chatAside?.mode ?? "asks";
  const chat = chatOf(nodeId);
  if (!engine.launched && !chat.launched) return engine.mode ?? "asks";
  // Launched and not read yet: the strictest of what it can safely be taken for.
  return threadModeOf(nodeId) ?? "asks";
}
