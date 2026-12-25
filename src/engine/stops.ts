/**
 * Who stopped a turn. The engine keeps the reason a stop is asked with on the run it stops (`run_interrupt_request`), and
 * writes its own when none comes: the person's Stop sends none, here as in the Chat view's page, and every other stop of
 * dummyPlane's says whose it is. So the record itself tells the person's Stop from the rest, after a restart too; a run
 * cut off with no request at all (the engine or the agent's program ended) was stopped by nobody.
 */

/** `guard`: the delete guard's check found a step it was never asked about. `agent`: another agent asked. `app`: dummyPlane itself. */
export type StopBy = "person" | "guard" | "agent" | "app";

/** What the engine (t3 0.1.16) writes for a stop that gave no reason, and for the Chat view's forced one. */
const PERSONS: ReadonlySet<unknown> = new Set(["Stopped by user", "Force stopped by user"]);

const REASONS: Record<Exclude<StopBy, "person">, string> = {
  guard: "Stopped by dummyPlane: its safety check was not asked about a tool call",
  agent: "Stopped by another agent",
  app: "Stopped by dummyPlane",
};

/** What a stop asked by `by` says to the engine: nothing for the person's. */
export const stopReason = (by: StopBy): { reason?: string } => (by === "person" ? {} : { reason: REASONS[by] });

/** Who asked for the stop whose record says `message`. Words that are not dummyPlane's are nobody's it knows: `app`. */
export function stopBy(message: unknown): StopBy {
  if (PERSONS.has(message)) return "person";
  return message === REASONS.guard ? "guard" : message === REASONS.agent ? "agent" : "app";
}
