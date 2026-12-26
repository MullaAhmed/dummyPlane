/**
 * What a browser writes over or erases, said at the PC with an Undo, as its deletes are. Quick edits of one thing are one
 * notice, told once the browser rests: the Undo then goes back to before the first. They are joined only while each begins
 * where the last one ended: with somebody else's work between them, one Undo for both would take that away too.
 */
import type { UndoOutcome } from "@/agents/agentChanges";
import type { Browser } from "../acts/run";
import { tellDone, type Deed } from "../acts/tell";
import { editMessages as t } from "./messages";

/** A browser that changes nothing for this long is done with the thing. */
export const RESTS_MS = 3_000;
/** One that never rests is told of all the same. */
export const WAITS_MOST_MS = 15_000;

/** A part of a thing (a card's title, a drawing) as it was and as the browser left it; null: not there. Copies, never a scene's own. */
export interface Part<T> {
  before: T | null;
  after: T | null;
}
export type Parts<T> = ReadonlyMap<string, Part<T>>;

export interface Overwrite<T> {
  /** The thing: edits of the same one are joined. */
  thing: string;
  parts: Parts<T>;
  /** What is said of them all. */
  deed: (parts: Parts<T>) => Omit<Deed, "undo">;
  /** Puts back each part that stands as it was left, and answers how many do not. */
  putBack: (parts: Parts<T>) => number;
}

interface Waiting {
  one: Overwrite<unknown>;
  parts: Map<string, Part<unknown>>;
  since: number;
  timer: ReturnType<typeof setTimeout>;
}

const waiting = new Map<string, Map<string, Waiting>>();

export const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Whether `parts` go on from where the edits that wait ended. */
const goesOn = (held: Waiting, parts: Parts<unknown>) => [...parts].every(([name, { before }]) => !held.parts.has(name) || same(held.parts.get(name)!.after, before));

function say(browser: Browser, thing: string) {
  const mine = waiting.get(browser.id);
  const held = mine?.get(thing);
  if (!mine || !held) return;
  clearTimeout(held.timer);
  mine.delete(thing);
  if (mine.size === 0) waiting.delete(browser.id);
  // What it made itself meanwhile, or put back as it was, took nothing from anybody.
  const parts = new Map([...held.parts].filter(([, { before, after }]) => before !== null && !same(before, after)));
  if (parts.size === 0) return;
  const undo = (): UndoOutcome => {
    const kept = held.one.putBack(parts);
    return kept === 0 ? { done: true } : { done: false, why: t.keptNewer(kept, parts.size) };
  };
  tellDone(browser, { ...held.one.deed(parts), undo });
}

/** Says that `browser` wrote over something, once it rests. */
export function tellOver<T>(browser: Browser, one: Overwrite<T>) {
  let held = waiting.get(browser.id)?.get(one.thing);
  if (held && !goesOn(held, one.parts)) {
    say(browser, one.thing);
    held = undefined;
  }
  // Nothing of somebody's was there, nor in what waits.
  if (!held && [...one.parts.values()].every(({ before }) => before === null)) return;
  const parts = new Map(held?.parts);
  for (const [name, { before, after }] of one.parts) parts.set(name, { before: parts.has(name) ? parts.get(name)!.before : before, after });
  const since = held?.since ?? Date.now();
  clearTimeout(held?.timer);
  const wait = Math.max(0, Math.min(RESTS_MS, since + WAITS_MOST_MS - Date.now()));
  const mine = waiting.get(browser.id) ?? waiting.set(browser.id, new Map()).get(browser.id)!;
  mine.set(one.thing, { one: one as unknown as Overwrite<unknown>, parts, since, timer: setTimeout(() => say(browser, one.thing), wait) });
}

/** Forgets what waits (tests: their clock stops with them). */
export function resetWaiting() {
  for (const mine of waiting.values()) for (const { timer } of mine.values()) clearTimeout(timer);
  waiting.clear();
}

/** Says at once what a browser took away, after what it wrote before: the Undos go from the newest back. */
export function tellGone(browser: Browser, deed: Deed) {
  for (const thing of [...(waiting.get(browser.id)?.keys() ?? [])]) say(browser, thing);
  tellDone(browser, deed);
}
