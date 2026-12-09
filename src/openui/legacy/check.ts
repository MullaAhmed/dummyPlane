import { createParser, type ParseResult } from "@openuidev/react-lang";
import { ROOT_LINE } from "../detect";
import { MAX_OUTPUT_CHARS } from "../kit/check";
import { legacyLibrary } from "./library";

/**
 * Reading and checking a program written with the old ("v1") library, which an
 * agent whose context still holds the old guide may write, and which is stored
 * from before the kit. It is never drawn as it is: `./toKit.ts` turns it into
 * a program of the kit. This tells what the old library makes of it: what it
 * cannot read (`../kit/KitOutputView.tsx` says so to the person) and whether
 * `../kit/accept.ts` may take it. The old design warnings (long prose, a
 * crowded Table) went with the old renderers: a program the kit refuses and
 * the old library reads is accepted with one warning that says to call
 * output_guide.
 */

let parser: ReturnType<typeof createParser> | null = null;
const parse = (text: string): ParseResult => {
  parser ??= createParser(legacyLibrary.toJSONSchema(), legacyLibrary.root);
  return parser.parse(text);
};

/** The old library's parse of `text` when it is OpenUI Lang with a root; null for anything else. */
export function readLegacy(text: string): ParseResult | null {
  if (!ROOT_LINE.test(text)) return null;
  try {
    const result = parse(text);
    return result.root ? result : null;
  } catch {
    return null;
  }
}

/** What prevents showing a program as the old library reads it: each in a line an agent can act on; empty when it reads. */
export function legacyErrors(text: string): string[] {
  const errors: string[] = [];
  if (!text.trim()) return ["The ui is empty: write an OpenUI Lang program, starting with root = Stack([...])."];
  if (text.length > MAX_OUTPUT_CHARS) return [`The ui is ${text.length} characters long; the most is ${MAX_OUTPUT_CHARS}. Show less, or split it into several outputs.`];
  if (!ROOT_LINE.test(text)) return ["The first line must be the root statement: root = Stack([...]) (or another component), then the others."];
  let result: ParseResult;
  try {
    result = parse(text);
  } catch (error) {
    return [`The ui could not be read: ${error instanceof Error ? error.message : String(error)}`];
  }
  if (result.meta.incomplete) errors.push("The program ends in the middle of a statement: a string, bracket or parenthesis is not closed.");
  for (const error of result.meta.errors) {
    if ((error as { severity?: string }).severity === "warning") continue;
    errors.push(`${error.statementId ? `In ${error.statementId}: ` : ""}${error.message}`);
  }
  if (result.meta.unresolved.length) errors.push(`Used but never defined: ${result.meta.unresolved.join(", ")}.`);
  if (result.queryStatements.length || result.mutationStatements.length) errors.push("Query() and Mutation() are not supported: output is static; write the data itself.");
  if (Object.keys(result.stateDeclarations).length) errors.push("$variables are not supported: output is static.");
  if (!result.root && errors.length === 0) errors.push("Nothing to show: root does not resolve to a component.");
  return errors;
}
