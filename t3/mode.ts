// How far a chat goes without asking, in the page: the app's own modes and words (src/chat/client/modes.ts), over the page's
// picker. The page keeps a pick as a draft its next message carries; here a pick goes to the app, which does what the
// chat's card does, and the page shows only what the app says holds.

/** Strictest first, as the page's own row of modes reads. */
const MODES = ["plan", "asks", "edits", "auto"] as const;
export type Mode = (typeof MODES)[number];
/** A chat's modes as the app says them: in force, what follows at its next turn, and those that would wait for it. */
export type ModeNow = { now: Mode; next?: Mode; later?: Mode[] };
export type ModeWords = { names: Record<Mode, string>; does: Record<Mode, readonly string[]>; later: string; then: string; failed: string; onPc: string; presetAsks?: string };
export type ModeOption = { mode: Mode; label: string; description: string; disabledReason?: string };
/** `value`: the option that is picked, the one to come when there is one. `now`: the one in force. */
export type ModeShown = { value: Mode; now: Mode; options: ModeOption[] };

const PAGE_NAMES: Readonly<Record<string, Mode>> = { "approval-required": "asks", "auto-accept-edits": "edits" };

/** A mode by the app's name or the page's; null for any other, full access included. */
export const chatModeNamed = (name: string): Mode | null => MODES.find((mode) => mode === name) ?? (Object.hasOwn(PAGE_NAMES, name) ? PAGE_NAMES[name]! : null);

/** `paired`: a browser of the person's, where the app takes a stricter mode alone. */
export function modeShown({ now, next, later }: ModeNow, words: ModeWords, paired: boolean): ModeShown {
  const value = next ?? now;
  const options = MODES.map((mode) => ({
    mode,
    label: next === mode ? words.then.replace("{now}", words.names[now]).replace("{next}", words.names[next]) : words.names[mode],
    description: [...(later?.includes(mode) ? [words.later] : []), ...words.does[mode]].join(". "),
    ...(paired && MODES.indexOf(mode) > MODES.indexOf(now) ? { disabledReason: words.onPc } : {}),
  }));
  return { value, now, options };
}

/** Asks the app for a mode (or for another pick: `./model.ts`); each answer goes to its own ask. `tell`: false when no app is there to hear it. */
export function asker<What = Mode>(tell: (message: { mode: { threadId: string; mode: What; ask: number } }) => boolean, patience = 15_000) {
  const waiting = new Map<number, (why: string | null) => void>();
  const threads = new Map<number, string>();
  let last = 0;
  return {
    /** Null once it is done, else why not ("" with nothing said). */
    ask: (threadId: string, mode: What): Promise<string | null> =>
      new Promise((resolve) => {
        const ask = ++last;
        const end = (why: string | null) => {
          clearTimeout(late);
          waiting.delete(ask);
          threads.delete(ask);
          resolve(why);
        };
        const late = setTimeout(() => end(""), patience);
        waiting.set(ask, end);
        threads.set(ask, threadId);
        if (!tell({ mode: { threadId, mode, ask } })) end("");
      }),
    /** The thread an ask still waits for. */
    threadOf: (ask: number) => threads.get(ask),
    answered: ({ ask, why }: { ask: number; why: string | null }) => waiting.get(ask)?.(typeof why === "string" ? why : null),
  };
}
