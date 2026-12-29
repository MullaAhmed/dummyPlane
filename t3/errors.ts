// A failed turn in the page, said once and as the canvas card says it (src/chat/ErrorWords.tsx). Upstream says it three
// times: the agent's CLI writes it as a reply, the engine makes an error row of it, and a banner lies over the
// conversation's first message. Here the row alone stays, in the app's words, with what to do next.

/** By kind (src/engine/errorKinds.ts), and `other` for one the app does not know: what happened, and what to do. */
export type ErrorWords = Record<string, { title: string; next: string }>;
type Row = { item: { id: string; type: string; runId?: string | null; text?: string; failure?: { message?: string; class?: string } } };

export function errorsOf(kindOf: (raw: string) => string | null, same: (reply: string, error: string) => boolean) {
  let words: ErrorWords | null = null;
  const messageOf = ({ item }: Row) => (item.type === "error" && typeof item.failure?.message === "string" ? item.failure.message : null);
  return {
    words(next: ErrorWords) {
      words = next;
    },
    /**
     * The error row's title and text (the session-logic.ts patch); null leaves the page's own: before the app gave its words.
     * `next` and `known`: for a failed turn drawn as on the card (the TimelineWorkEntryRow.tsx patch), which folds a known error's own words.
     */
    shown(raw: string): { label: string; detail: string; next: string; known: boolean } | null {
      const kind = kindOf(raw);
      const said = words && (words[kind ?? "other"] ?? words.other);
      // Its own words stay in the row's text, in a known one too: a row the box does not draw has no fold for them.
      return said ? { label: said.title, detail: `${raw}\n${said.next}`, next: said.next, known: kind !== null && words![kind] !== undefined } : null;
    },
    /** The replies that only say what the error right after them says, by item id. */
    repeats(rows: readonly Row[]): ReadonlySet<string> {
      const found = new Set<string>();
      let last: Row | null = null;
      for (const row of rows) {
        if (row.item.type === "checkpoint") continue;
        const error = messageOf(row);
        if (error !== null && last?.item.type === "assistant_message" && last.item.runId === row.item.runId && same(last.item.text ?? "", error)) found.add(last.item.id);
        last = row;
      }
      return found;
    },
    /** The conversation holds this error as a row: a banner over it would say it again. */
    inRows: (rows: readonly Row[], error: string): boolean => rows.some((row) => messageOf(row) === error),
  };
}
