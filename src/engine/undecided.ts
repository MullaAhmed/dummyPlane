import { personMayStart } from "@/agents/personStart";
import type { FromBrowser } from "@/agents/startQuestion";
import { nodesStore, sessionOf } from "@/store/nodes";

/**
 * A chat's next turn would run without a check of its project (a thing that may refuse a call), and the person has
 * neither approved it nor started without it. Thrown for the person's own message alone, before anything of the turn's
 * kit is registered, moved to or said: whoever sends asks first, then goes on with whatever the kit is by then.
 */
export class Undecided extends Error {}

/** Puts that question, the one a start puts, for chat `nodeId`: false when the person gave up, and nothing is sent. */
export async function personSendsOn(nodeId: string, from?: FromBrowser): Promise<boolean> {
  const record = nodesStore.getState().nodes[nodeId];
  const cwd = sessionOf(record)?.cwd;
  // Closed meanwhile: there is nobody to ask for.
  if (!record || cwd === undefined) return false;
  return personMayStart(record.workspaceId, ["claude"], cwd, { message: true, from });
}
