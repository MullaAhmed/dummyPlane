import { createParser, type ParseResult } from "@openuidev/react-lang";
import { hasKitMark } from "../kit/check";
import { KIT_NAMES, kitLibrary } from "../kit/library";
import { LEGACY_NAMES, legacyLibrary } from "./library";

/**
 * Which library a program of OpenUI Lang is written in (card C1 of the
 * output-nodes plan, §2.3). Arguments are positional, so one library cannot
 * read both: nine names mean different things in the old library and in the
 * kit (Stack, Card, Tabs, Table, Callout, Image, BarChart, LineChart, Button,
 * and Text), and an old `Callout("success", "Every check passes", "Ready")`
 * would read in the kit with its title and description swapped.
 *
 * 1. A program that ends with the kit mark (`// openui: kit`) is the kit's:
 *    the app wrote the mark when it accepted it.
 * 2. Otherwise by the components it calls, outside strings: a name only the kit
 *    has (TextContent, Tag, Col…) says kit, a name only the old library has
 *    (Row, Heading, Stat, Badge…) says old; both or neither, and the one that
 *    reads with fewer errors wins.
 * 3. A tie is old: everything unmarked was stored before the kit, and a tie
 *    means only colliding names are used, where the worst a wrong guess does
 *    is swap the words of one Callout.
 */

export type ProgramLibrary = "kit" | "v1";

/** Every component name a program calls, outside strings and comments, and not an action (`@Name(…)`). */
export function calledNames(text: string): Set<string> {
  const names = new Set<string>();
  let i = 0;
  while (i < text.length) {
    const char = text[i];
    if (char === '"') {
      i++;
      while (i < text.length && text[i] !== '"') i += text[i] === "\\" ? 2 : 1;
      i++;
    } else if (char === "#" || (char === "/" && text[i + 1] === "/")) {
      while (i < text.length && text[i] !== "\n") i++;
    } else if (/[A-Za-z_]/.test(char) && !/[A-Za-z0-9_$@]/.test(text[i - 1] ?? "")) {
      const start = i;
      while (i < text.length && /[A-Za-z0-9_]/.test(text[i])) i++;
      const name = text.slice(start, i);
      let after = i;
      while (after < text.length && /[ \t]/.test(text[after])) after++;
      if (/^[A-Z]/.test(name) && text[after] === "(") names.add(name);
    } else i++;
  }
  return names;
}

const legacyNames = new Set(LEGACY_NAMES);
const kitNames = new Set(KIT_NAMES);
/** Names that tell the libraries apart: computed from both, never written by hand. */
const v1Only = new Set([...legacyNames].filter((name) => !kitNames.has(name)));
const kitOnly = new Set([...kitNames].filter((name) => !legacyNames.has(name)));

const parsers: Partial<Record<ProgramLibrary, ReturnType<typeof createParser>>> = {};
function errorsIn(text: string, library: ProgramLibrary): number {
  const lib = library === "kit" ? kitLibrary : legacyLibrary;
  parsers[library] ??= createParser(lib.toJSONSchema(), lib.root);
  let result: ParseResult;
  try {
    result = parsers[library]!.parse(text);
  } catch {
    return Number.POSITIVE_INFINITY;
  }
  return result.meta.errors.filter((error) => (error as { severity?: string }).severity !== "warning").length + result.meta.unresolved.length + (result.root ? 0 : 1);
}

/** The library `text` is written in; a tie, and a text that is not a program at all, are the old one. */
export function programLibrary(text: string): ProgramLibrary {
  if (hasKitMark(text)) return "kit";
  const names = calledNames(text);
  const kit = [...names].some((name) => kitOnly.has(name));
  const old = [...names].some((name) => v1Only.has(name));
  if (kit && !old) return "kit";
  if (old && !kit) return "v1";
  return errorsIn(text, "kit") < errorsIn(text, "v1") ? "kit" : "v1";
}
