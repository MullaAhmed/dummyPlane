import { createParser, type ParseResult } from "@openuidev/react-lang";
import { httpUrl } from "../actions";
import { ROOT_LINE } from "../detect";
import { KIT_NAMES, kitLibrary, REMOVED_NAMES } from "./library";
import { readabilityKit, type ReadabilityContext } from "./readability";

/**
 * Reading and checking a program written with OpenUI's kit (card B1 of the
 * output-nodes plan). The check is what `show_output`, `report` and `finish`
 * run before a program is stored; its errors are lines an agent can act on.
 *
 * Nothing in an output runs by itself: no forms, `$variables`, Query or
 * Mutation, and the only actions are `@ToAssistant("…")`, which types into the
 * agent's terminal, and `@OpenUrl("https://…")`, which opens the browser.
 */

/** The most an output may hold, its source: past it, a node and the saved scene would carry too much. */
export const MAX_OUTPUT_CHARS = 200_000;

/**
 * A program accepted as a kit program is stored with this last line. The
 * parser takes a `//` line for a comment and ignores it, so the program reads
 * the same with or without it (kit.test pins that); an old program has none.
 */
export const KIT_MARK = "// openui: kit";

const MARK = /(?:\r?\n)[ \t]*\/\/ openui: kit[ \t]*(?:\r?\n)*$/;

/** Whether `text` ends with the kit mark: it was written for the kit. */
export const hasKitMark = (text: string): boolean => MARK.test(text);

/** `text` without its kit mark. */
export const stripKitMark = (text: string): string => text.replace(MARK, "");

/** `text` ending with the kit mark, once: strip, then append. */
export const withKitMark = (text: string): string => `${stripKitMark(text).replace(/\s+$/, "")}\n${KIT_MARK}`;

let parser: ReturnType<typeof createParser> | null = null;
/** The kit's parse of `text`. It throws on what no parser could read. */
export function parseKit(text: string): ParseResult {
  parser ??= createParser(kitLibrary.toJSONSchema(), kitLibrary.root);
  return parser.parse(text);
}

export interface KitCheck {
  /** What prevents showing it, each in a line an agent can act on; empty when it can be shown. */
  errors: string[];
  /** What shows, but not as the agent may think. */
  warnings: string[];
}

/** An action in the parse tree: `@ToAssistant(…)`, `@OpenUrl(…)`, `Action([…])`, `@Run(…)`, `@Set(…)`. */
export interface ActionNode {
  k: "Comp";
  name: string;
  args?: { k: string; v?: unknown; els?: unknown[] }[];
}
const isActionNode = (value: unknown): value is ActionNode => typeof value === "object" && value !== null && (value as { k?: unknown }).k === "Comp" && typeof (value as { name?: unknown }).name === "string";

/** Every action step in a parsed value, `Action([…])` opened: the steps `@ToAssistant`, `@OpenUrl` and the rest. */
export function actionSteps(value: unknown, into: ActionNode[] = []): ActionNode[] {
  if (Array.isArray(value)) value.forEach((item) => actionSteps(item, into));
  else if (isActionNode(value)) {
    if (value.name === "Action") (value.args ?? []).forEach((arg) => actionSteps(arg.els ?? [], into));
    else into.push(value);
  } else if (typeof value === "object" && value !== null) Object.values(value).forEach((item) => actionSteps(item, into));
  return into;
}

/** What the program's actions break: a step other than the two, or an `@OpenUrl` that is not a literal http(s) address. */
function actionErrors(root: unknown): string[] {
  const errors: string[] = [];
  for (const step of actionSteps(root)) {
    if (step.name === "ToAssistant") continue;
    if (step.name === "OpenUrl") {
      const first = step.args?.[0];
      if (first?.k !== "Str" || httpUrl(first.v) === null) errors.push(`@OpenUrl takes a literal http or https address, as @OpenUrl("https://example.com"): ${first?.k === "Str" ? `"${String(first.v).slice(0, 40)}"` : "a computed value"} is not one.`);
      continue;
    }
    errors.push(`@${step.name} is not available in dummyPlane: an output is read-only. The actions are @ToAssistant("a message for your terminal") and @OpenUrl("https://…").`);
  }
  return [...new Set(errors)];
}

/** An error of the parser as one line an agent can act on: the removed names say so, the unknown ones point to the guide. */
function lineOf(error: { code?: string; component?: string; message: string; statementId?: string }): string {
  const where = error.statementId ? `In ${error.statementId}: ` : "";
  if (error.code === "unknown-component") {
    const name = error.component ?? "";
    if (REMOVED_NAMES.includes(name)) {
      const why = /^(Form|FormControl|Label|Input|TextArea|Select|SelectItem|DatePicker|Slider|CheckBox|Radio|Switch|Chip|OptionCard|EditableTable)/.test(name)
        ? "an output is read-only: nothing is typed into it"
        : /Image|VisualCard/.test(name)
          ? "pictures from a web address are not shown: use Image(alt, path) with a file on this machine"
          : name === "Carousel"
            ? "it hides content sideways: use Tabs, or lay the items out"
            : "it needs variables, and an output has none";
      return `${where}${name} is not available in dummyPlane: ${why}.`;
    }
    return `${where}Unknown component "${name}": call output_guide for the components.`;
  }
  return `${where}${error.message}`;
}

/** Whether `text` can be shown as an output of the kit, and if not, why, in plain words. */
export function checkKit(text: string, context: ReadabilityContext = {}): KitCheck {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!text.trim()) return { errors: ["The ui is empty: write an OpenUI Lang program, starting with root = Stack([...])."], warnings };
  if (text.length > MAX_OUTPUT_CHARS) return { errors: [`The ui is ${text.length} characters long; the most is ${MAX_OUTPUT_CHARS}. Show less, or split it into several outputs.`], warnings };
  if (!ROOT_LINE.test(text)) return { errors: ["The first line must be the root statement: root = Stack([...]) (or another component), then the others."], warnings };
  let result: ParseResult;
  try {
    result = parseKit(text);
  } catch (error) {
    return { errors: [`The ui could not be read: ${error instanceof Error ? error.message : String(error)}`], warnings };
  }
  if (result.meta.incomplete) errors.push("The program ends in the middle of a statement: a string, bracket or parenthesis is not closed.");
  for (const error of result.meta.errors) {
    const line = lineOf(error as { code?: string; component?: string; message: string; statementId?: string });
    if ((error as { severity?: string }).severity === "warning") warnings.push(line);
    else errors.push(line);
  }
  if (result.meta.unresolved.length) errors.push(`Used but never defined: ${result.meta.unresolved.join(", ")}.`);
  if (result.queryStatements.length || result.mutationStatements.length) errors.push("Query() and Mutation() are not available in dummyPlane: output is static; write the data itself.");
  if (Object.keys(result.stateDeclarations).length) errors.push("$variables are not available in dummyPlane: output is static; write the value itself.");
  errors.push(...actionErrors(result.root));
  if (!result.root && errors.length === 0) errors.push("Nothing to show: root does not resolve to a component.");
  if (result.meta.orphaned.length) warnings.push(`Defined but not reachable from root, so not shown: ${result.meta.orphaned.join(", ")}.`);
  if (errors.length === 0) warnings.push(...readabilityKit(result.root, context));
  return { errors: [...new Set(errors)], warnings };
}

/** The kit's parse of `text` when it is OpenUI Lang with a root; null for anything else. */
export function readKit(text: string): ParseResult | null {
  if (!ROOT_LINE.test(text)) return null;
  try {
    const result = parseKit(text);
    return result.root ? result : null;
  } catch {
    return null;
  }
}

/** Whether `name` is a component an agent may write. */
export const isKitName = (name: string): boolean => KIT_NAMES.includes(name);
