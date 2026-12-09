import { legacyErrors } from "../legacy/check";
import { checkKit, hasKitMark, withKitMark } from "./check";

/**
 * What show_output, report and finish do with a program an agent wrote (card
 * D1a of the output-nodes plan, §2.3 rule 3): check it as a program of the kit
 * first, and if it passes accept it, stored with the kit's mark. An agent whose
 * context still holds the old guide writes the old components: if the kit
 * refuses it and the old library reads it, it is accepted unmarked, with a
 * warning, and shown translated (`../legacy/toKit.ts`). If both refuse it, the
 * kit's errors come back: they are what the guide teaches. The old library's
 * own design warnings are gone with its renderers: the one warning says to read
 * the guide.
 */

/** What an agent is told when its program is read as an old one. */
export const V1_WARNING = "Written with dummyPlane's old components; it is shown translated. Call output_guide for the current ones.";

export interface Accepted {
  /** What prevents showing it, each in a line an agent can act on. */
  errors: string[];
  /** What shows, but not as the agent may think. */
  warnings: string[];
  /** Of those, what is about how the output reads (long prose, a crowded Table, a Callout too many): the person is told of these too. An old program's one warning is for its agent alone. */
  notes: string[];
  /** The text to store: the program with the kit's mark, or as it was written when it is an old one. */
  ui: string;
}

export function acceptProgram(raw: string, context: { title?: string } = {}): Accepted {
  const kit = checkKit(raw, context);
  if (kit.errors.length === 0) return { errors: [], warnings: kit.warnings, notes: kit.warnings, ui: withKitMark(raw) };
  // A program that carries the mark was written for the kit: its errors are the kit's.
  if (hasKitMark(raw)) return { errors: kit.errors, warnings: kit.warnings, notes: [], ui: raw };
  if (legacyErrors(raw).length === 0) return { errors: [], warnings: [V1_WARNING], notes: [], ui: raw };
  return { errors: kit.errors, warnings: kit.warnings, notes: [], ui: raw };
}
