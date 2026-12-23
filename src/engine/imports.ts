/**
 * The threads the engine imports from a CLI's saved sessions (`agentSessions.import`, `./sessions.ts`), and which of them
 * nothing but the gate may touch. Kept apart from `./sessions.ts`: the chat list reads it, and needs none of the engine.
 */

/** A thread the engine imported from a CLI's saved session: `import:<instance>:<session>`. */
export const isImported = (threadId: string) => threadId.startsWith("import:");

/** The imports being gated now (`gateThread`, "Continue as chat"): none may be opened meanwhile, it is getting its card. */
const gating = new Set<string>();

let changes = 0;

/** Marks import `threadId` as being gated, or no longer. */
export function markGating(threadId: string, on: boolean) {
  if (on) gating.add(threadId);
  else gating.delete(threadId);
  changes += 1;
}

/** Whether import `threadId` is being gated now. */
export const isGating = (threadId: string) => gating.has(threadId);

/** Changes at each mark: what a list made of `heldImport` is read again for. */
export const gatingChanges = () => changes;

/**
 * Whether thread `threadId` (its engine row `record`) is an import dummyPlane has not gated: on the engine's own Claude
 * instance, in the mode it came in (full access), without the guard; or being gated now. One of them may be the copy
 * of a dummyPlane chat's own session (the engine's import takes those too: two threads on one session). It is in no
 * list, and nothing opens it, takes it out of the archive or sends to it but the gate (`gateThread`).
 */
export function heldImport(threadId: string, record: Readonly<Record<string, unknown>> | undefined): boolean {
  if (!isImported(threadId)) return false;
  if (gating.has(threadId)) return true;
  // Full access is never given by dummyPlane: whatever it stands on, the gate did not set it up.
  if (record?.runtimeMode === "full-access") return true;
  const instance = (record?.modelSelection as Readonly<Record<string, unknown>> | undefined)?.instanceId;
  return !(typeof instance === "string" && instance.startsWith("dp-"));
}
