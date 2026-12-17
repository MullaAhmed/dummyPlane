/**
 * What an agent changed, as its toast and the notification panel's row draw it (docs/design-system.md, Alerts): the thing
 * first, alone on its line, then who did what to it, quieter: "Fix the login redirect" over "Thor · moved to Done". It is
 * no sentence, so a long name needs no quotes and is cut on its own line without taking the rest with it.
 */
export interface ChangeLine {
  /** The agent or Fleet that did it, by name. */
  who: string;
  /** The thing changed, by its own name, whole: the toast cuts it to its line. */
  what: string;
  /** What was done to it, a few words that follow the name: "moved to Done". */
  did: string;
}

/** The quiet line under the thing: "Thor · moved to Done". */
export const changeDid = ({ who, did }: ChangeLine): string => `${who} · ${did}`;
