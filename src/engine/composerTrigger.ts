/**
 * Which menu the word at the cursor opens in the message field: files (`@`), commands (`/`) or skills (`$`, or another
 * currency sign).
 */

export interface Trigger {
  kind: "file" | "command" | "skill";
  /** What is typed after the sign, up to the cursor. */
  query: string;
  /** The text a choice replaces: from the sign to the cursor. */
  from: number;
  to: number;
}

/** Null for a path, an amount of money, a sign inside a word, a file already named with its lines, or a finished word. */
export function triggerAt(_text: string, _cursor: number): Trigger | null {
  throw new Error("triggerAt is not written yet");
}
