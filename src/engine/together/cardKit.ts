import { nodesStore, sessionOf } from "@/store/nodes";
import type { EngineConnection } from "../connection";
import { chatKit } from "../engine";
import { chatChoices, kitShapeOf } from "./choices";

/**
 * The instance chat `nodeId` is to run on as its card has it now: its role and folders, its account, its preset and what
 * was chosen for it alone. `asks`: for the person's own start or message (`../undecided.ts`).
 */
export async function cardKit(connection: EngineConnection, nodeId: string, asks = false): Promise<string> {
  const payload = sessionOf(nodesStore.getState().nodes[nodeId]);
  return chatKit(connection, nodeId, payload?.cwd ?? "", kitShapeOf(nodeId, payload), await chatChoices(nodeId, payload), asks);
}
