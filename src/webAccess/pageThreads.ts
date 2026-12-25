/**
 * The thread each Chat view page in the person's browsers has on its screen, as its route last said it. A page closed
 * says nothing: its thread counts as read until web access ends.
 */
const shown = new Map<number, string>();

export function notePageThread(page: number, threadId: string | undefined): void {
  if (threadId) shown.set(page, threadId);
  else shown.delete(page);
}

export const forgetPages = () => shown.clear();

/** Whether a page in a browser shows thread `threadId`. */
export const readByPages = (threadId: string): boolean => [...shown.values()].includes(threadId);
