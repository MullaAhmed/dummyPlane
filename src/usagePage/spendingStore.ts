import { createStore, useStore } from "zustand";
import type { EngineConnection } from "@/engine/connection";
import { spendingOf, summaryInput, type Period, type Spending } from "./spending";

/*
 * The spending the page read, kept while dummyPlane runs: the page opens again on what it showed, then reads anew. The
 * engine answers at once with its last count when it has one, and counts the sessions again behind it.
 */

interface SpendingState {
  /** The period on show. */
  period: Period;
  read: Partial<Record<Period, Spending>>;
  /** The periods being read. */
  reading: Partial<Record<Period, boolean>>;
  /** Why the last read of a period failed; gone with its next one. */
  failed: Partial<Record<Period, unknown>>;
}

const START: SpendingState = { period: 30, read: {}, reading: {}, failed: {} };
export const spendingStore = createStore<SpendingState>()(() => START);
export const useSpending = <T,>(selector: (state: SpendingState) => T): T => useStore(spendingStore, selector);
export const choosePeriod = (period: Period) => spendingStore.setState({ period });

/** A page that comes back on screen reads anew what is older than this. */
export const SPENDING_FRESH = 60_000;
/** The first count of a PC with years of sessions takes minutes; one that takes longer will not come. */
const READ_LIMIT = 5 * 60_000;

/** The last read of each period: an earlier one that answers late says nothing any more. */
const turns = new Map<Period, object>();

const withLimit = async <T,>(work: Promise<T>): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("The engine did not answer in time")), READ_LIMIT);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
};

/** Reads `period` again: at once from the engine's last count, then counted anew. `fresh`: the person asked, whatever its age. Never rejects. */
export async function readSpending(connection: EngineConnection, period: Period, { fresh, now = Date.now() }: { fresh: boolean; now?: number }): Promise<void> {
  const { read, reading } = spendingStore.getState();
  if (!fresh && (reading[period] || now - (read[period]?.readAt ?? 0) < SPENDING_FRESH)) return;
  const mine = {};
  turns.set(period, mine);
  const said = (change: { read?: Spending; reading?: boolean; failed?: unknown }) => {
    if (turns.get(period) !== mine) return;
    spendingStore.setState((s) => ({
      ...("read" in change ? { read: { ...s.read, [period]: change.read } } : {}),
      ...("reading" in change ? { reading: { ...s.reading, [period]: change.reading } } : {}),
      ...("failed" in change ? { failed: { ...s.failed, [period]: change.failed } } : {}),
    }));
  };
  said({ reading: true, failed: undefined });
  const input = summaryInput(period, now);
  const ask = async (how: Record<string, boolean>) => spendingOf(await withLimit(connection.call("server.getUsageSummary", { ...input, ...how })), input);
  try {
    let answer = await ask(fresh ? { awaitRefresh: true } : { provisional: true });
    if (answer.refreshing && !fresh) {
      said({ read: answer });
      answer = await ask({ awaitRefresh: true });
    }
    said({ read: answer, reading: false });
  } catch (error) {
    console.warn("the engine's count of what was used failed", error);
    said({ reading: false, failed: error });
  }
}

/** The prices changed: what was counted for the periods not on show is of the old ones. */
export function dropOtherPeriods() {
  for (const period of [...turns.keys()]) if (period !== spendingStore.getState().period) turns.delete(period);
  spendingStore.setState(({ period, read, reading, failed }) => ({ read: { [period]: read[period] }, reading: { [period]: reading[period] }, failed: { [period]: failed[period] } }));
}

/** What was read is no longer to be shown: the person took the permission back. */
export function forgetSpending() {
  turns.clear();
  spendingStore.setState({ read: {}, reading: {}, failed: {} });
}
