/** The picker's change of a chat's mode. A person's alone: no agent's tool leads here (`./chatModePicker.test.ts`). */
import { nodesStore, terminalOf } from "@/store/nodes";
import type { ChatMode } from "@/nodes/types";
import { modeSettings } from "./chatMode";
import { chatOf } from "./chatStore";
import { threadCommand } from "./threadCommand";

/** On the node at once, and in the engine once it has the thread. False when the engine refused it. */
export async function setChatMode(nodeId: string, mode: ChatMode): Promise<boolean> {
  const engine = terminalOf(nodesStore.getState().nodes[nodeId])?.engine;
  if (!engine) return false;
  nodesStore.getState().update(nodeId, { engine: { ...engine, mode } });
  if (!engine.launched && !chatOf(nodeId).launched) return true;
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
