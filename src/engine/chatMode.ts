/**
 * How a chat asks before it acts: kept on its node, told to the engine at its launch and at each change. A person's
 * choice alone: no agent's tool sets it, and a sub-agent's is never looser than its parent's (`stricter`).
 */
import { nodesStore, terminalOf } from "@/store/nodes";
import type { ChatMode } from "@/nodes/types";
import { chatOf } from "./chatStore";
import { threadCommand } from "./threadCommand";

/** Strictest first: a plan writes nothing, `asks` asks, `edits` writes files unasked, `auto` judges by itself. */
const MODES: readonly ChatMode[] = ["plan", "asks", "edits", "auto"];

export const stricter = (a: ChatMode, b: ChatMode): ChatMode => MODES[Math.min(MODES.indexOf(a), MODES.indexOf(b))];

/** The mode as the engine takes it: never full access. */
export function modeSettings(mode: ChatMode = "asks") {
  const runtimeMode = mode === "edits" ? "auto-accept-edits" : mode === "auto" ? "auto" : "approval-required";
  return { runtimeMode, interactionMode: mode === "plan" ? "plan" : "default" } as const;
}

/** For a picker: on the node at once, and in the engine once it has the thread. False when the engine refused it. */
export async function setChatMode(nodeId: string, mode: ChatMode): Promise<boolean> {
  const engine = terminalOf(nodesStore.getState().nodes[nodeId])?.engine;
  if (!engine) return false;
  nodesStore.getState().update(nodeId, { engine: { ...engine, mode } });
  if (!chatOf(nodeId).launched) return true;
  const { runtimeMode, interactionMode } = modeSettings(mode);
  try {
    await threadCommand(engine.threadId, { type: "thread.runtime-mode.set", runtimeMode });
    await threadCommand(engine.threadId, { type: "thread.interaction-mode.set", interactionMode });
    return true;
  } catch (error) {
    console.warn("the chat's mode was not changed", error);
    nodesStore.getState().update(nodeId, { engine });
    return false;
  }
}
