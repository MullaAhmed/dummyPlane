import { kitLibrary } from "../kit/library";

/**
 * Writing OpenUI Lang from a tree (card C1 of the output-nodes plan): what
 * `./toKit.ts` turns an old program into, as text the kit reads.
 *
 * Arguments are positional, in the order of the kit library's own JSON schema
 * (the order its parser maps by). An optional argument in the middle that a
 * component does not give is written `null`, which the parser skips; trailing
 * ones are left out. Strings are double-quoted with the escapes the parser
 * reads back; every other character, an emoji or a CJK one, is written as it is.
 */

/** A component call: its name and its props by name. A prop that is `undefined` is not given. */
export interface Call {
  name: string;
  props: Record<string, Value>;
}
/** Text the printer writes as it is: an action (`@ToAssistant("…")`), made by `toAction`. */
export interface Raw {
  raw: string;
}
export type Value = string | number | boolean | null | undefined | Call | Raw | Value[] | { [key: string]: Value };

export const call = (name: string, props: Record<string, Value>): Call => ({ name, props });
const isCall = (value: unknown): value is Call => typeof value === "object" && value !== null && "name" in value && "props" in value && typeof (value as Call).name === "string";
const isRaw = (value: unknown): value is Raw => typeof value === "object" && value !== null && !isCall(value) && typeof (value as Raw).raw === "string" && Object.keys(value).length === 1;

/** A string as the parser reads it back: double quotes, the backslash escapes, nothing else changed. */
export function quote(text: string): string {
  return `"${text.replace(/[\\"\n\r\t]/g, (char) => ({ "\\": "\\\\", '"': '\\"', "\n": "\\n", "\r": "\\r", "\t": "\\t" })[char]!)}"`;
}

/** An action as the kit reads it: `@ToAssistant("message")`, `@OpenUrl("https://…")`. */
export const toAction = (step: "ToAssistant" | "OpenUrl", argument: string): Raw => ({ raw: `@${step}(${quote(argument)})` });

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** The props of each kit component, in the order of its arguments. */
let order: Record<string, string[]> | null = null;
function argumentsOf(name: string): string[] {
  if (!order) {
    const defs = (kitLibrary.toJSONSchema() as { $defs?: Record<string, { properties?: Record<string, unknown> }> }).$defs ?? {};
    order = Object.fromEntries(Object.entries(defs).map(([component, def]) => [component, Object.keys(def.properties ?? {})]));
  }
  const names = order[name];
  if (!names) throw new Error(`printer: ${name} is not a component of the kit`);
  return names;
}

/** `value` as OpenUI Lang. */
export function print(value: Value): string {
  if (value === null || value === undefined) return "null";
  if (typeof value === "string") return quote(value);
  // A number the parser cannot read (NaN, Infinity) is 0: a bar with no share, as it always drew.
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "0";
  if (typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return `[${value.map(print).join(", ")}]`;
  if (isCall(value)) {
    const names = argumentsOf(value.name);
    for (const key of Object.keys(value.props)) if (!names.includes(key)) throw new Error(`printer: ${value.name} has no argument ${key}`);
    let last = -1;
    names.forEach((key, i) => {
      if (value.props[key] !== undefined) last = i;
    });
    return `${value.name}(${names
      .slice(0, last + 1)
      .map((key) => print(value.props[key]))
      .join(", ")})`;
  }
  if (isRaw(value)) return value.raw;
  return `{${Object.entries(value)
    .filter(([, v]) => v !== undefined)
    .map(([key, v]) => `${IDENTIFIER.test(key) ? key : quote(key)}: ${print(v)}`)
    .join(", ")}}`;
}

export const isCallValue = isCall;
export const isRawValue = isRaw;
