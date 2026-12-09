import { createParser, type ParseResult } from "@openuidev/react-lang";
import { outputLibrary } from "../library";

/**
 * The corpus of old ("v1") OpenUI programs, for tests only (card A1 of the
 * OpenUI kit move): `corpus/*.oui`, one program per file, named by where it
 * comes from. `gallery-*` and `harness-*` are the audit harness's agent
 * outputs, `guide-*` the examples of the old output guide, `lib-*`, `image-*`,
 * `plain-*` and `node-*` come from the app's own tests, `template-*` from the
 * agent presets, `mixed-*` are edge cases that parse, and `broken-*` do not
 * (the snapshots must cover the error paths too).
 */

const sources = import.meta.glob("./corpus/*.oui", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

/** Every program, sorted by name; git may check the files out with CRLF, the programs are LF. */
export const corpus: [name: string, text: string][] = Object.entries(sources)
  .map(([path, text]): [string, string] => [path.replace(/^.*\/(.*)\.oui$/, "$1"), text.replace(/\r\n/g, "\n")])
  .sort(([a], [b]) => a.localeCompare(b));

const parser = createParser(outputLibrary.toJSONSchema(), outputLibrary.root);

/**
 * Fields later versions of the parser add to what it read, which the app does
 * not use and the snapshots predate: lang-core 1.3.0 gives every element a
 * `componentId` ("root", "root.0", …). Anything else that changes is a finding.
 */
const ADDED = new Set(["componentId"]);

/** What the parser read, as plain JSON: the fields the app uses, without those later versions added (ADDED). */
export function readTree(text: string) {
  const result: ParseResult = parser.parse(text);
  return JSON.parse(
    JSON.stringify(
      {
        root: result.root,
        meta: result.meta,
        stateDeclarations: result.stateDeclarations,
        queryStatements: result.queryStatements,
        mutationStatements: result.mutationStatements,
      },
      (key, value) => (ADDED.has(key) ? undefined : value),
    ),
  );
}
