/**
 * The threads the Chat view's page is about to launch (`./clientGate.ts`). Their card is placed first, as a chat's that the
 * engine has, and asks for its thread at once: the engine has none yet, which it would else take for a deleted chat's, for
 * good. Such a card waits, connecting, until the thread stands in the engine's list, and then asks again.
 */
import { shellStore } from "./roster";

/** A launch the engine took shows in its list at once: past this, the chat is not coming. */
const COMES_WITHIN_MS = 30_000;
/** One answer that was on its way when the thread came may still say there is none: the next that does means a deleted one. */
const LATE_ANSWER_MS = 5_000;

interface Coming {
  /** The cards that asked too early. */
  asks: Set<() => void>;
  here: boolean;
}
const coming = new Map<string, Coming>();

/** Holds thread `threadId` as on its way, from before its card is placed. Answers what ends it: called with whether the launch went on to the engine. */
export function expectThread(threadId: string): (launched: boolean) => void {
  const mine: Coming = { asks: new Set(), here: false };
  coming.set(threadId, mine);
  let late: ReturnType<typeof setTimeout> | undefined;
  const settle = (keptFor: number) => {
    unhear();
    clearTimeout(late);
    mine.here = true;
    late = setTimeout(() => coming.get(threadId) === mine && coming.delete(threadId), keptFor);
    const asks = [...mine.asks];
    mine.asks.clear();
    for (const ask of asks) ask();
  };
  const look = () => {
    if (!mine.here && shellStore.getState().shell.records[threadId]) settle(LATE_ANSWER_MS);
  };
  const unhear = shellStore.subscribe(look);
  return (launched) => {
    if (mine.here) return;
    if (launched) late = setTimeout(() => giveUp(), COMES_WITHIN_MS);
    else giveUp();
  };
  /** It is not coming: its card asks once more, and reads as what the engine then says. */
  function giveUp() {
    if (coming.get(threadId) === mine) coming.delete(threadId);
    settle(0);
  }
}

/** Whether `threadId`, which the engine just said it has not, is on its way: `again` is then called once it is there, or given up. */
export function askedTooEarly(threadId: string, again: () => void): boolean {
  const one = coming.get(threadId);
  if (!one) return false;
  if (one.here) {
    coming.delete(threadId);
    queueMicrotask(again);
  } else one.asks.add(again);
  return true;
}
