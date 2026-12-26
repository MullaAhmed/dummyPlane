// When what went wrong in a chat is over, as the canvas card has it (src/engine/reducer.ts `withoutErrors`): the request it
// was said over is settled, or the next run began. The page keeps the refusal of a command of the page's until the person
// closes it or sends from its composer: answered since, or stopped, it still said "This question needs an answer".

/** Where a thread stands: its run under way, whether it waits for a permission, since when its oldest question waits. */
export type Standing = { threadId: string; run: string | null; approval: boolean; question: string | null };

export const errorOver = (was: Standing, now: Standing): boolean =>
  was.threadId === now.threadId && ((now.run !== null && now.run !== was.run) || (was.approval && !now.approval) || (was.question !== null && was.question !== now.question));
