import type { CarriedCard, TerminalPayload } from "@/nodes/types";

/**
 * The cards an agent carries whose work is under way, in the order it was handed to it: the last one is its latest work.
 * Not those its last report settled. Pure, and free of the boards' code: the terminal's header reads it too.
 */
export const workCards = (payload: Pick<TerminalPayload, "forCards"> | undefined): CarriedCard[] => (payload?.forCards ?? []).filter((carried) => !carried.settled);

/** Its latest work's card: the one its header names. */
export const latestCard = (payload: Pick<TerminalPayload, "forCards"> | undefined): CarriedCard | undefined => workCards(payload).slice(-1)[0];
