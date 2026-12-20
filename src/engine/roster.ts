import type { ChatAgentState } from "./agentState";
import type { ChatRow } from "./shell";
import type { EngineLink } from "./supervisor";

/**
 * Where a chat nobody opened stands, as any agent: from its row in the engine's list. `row` is undefined for a chat not
 * launched yet, once the list came (`listed`).
 */
export function rowAgentState(_link: EngineLink, _listed: boolean, _row: ChatRow | undefined): ChatAgentState {
  throw new Error("rowAgentState is not written yet");
}

/**
 * Tells the state of every chat of the canvas to the stores any agent is read from, whether its node was ever shown: a
 * chat reads right in the lists from the moment its project opens. The engine is wanted as soon as there is one chat.
 * A chat opened here says more itself (`./chatSession.ts`), and is left to it. Returns what stops it.
 */
export function installRoster(): () => void {
  throw new Error("installRoster is not written yet");
}
