import type { ParseResult } from "@openuidev/react-lang";
import type { Tone } from "./tones";

/**
 * The verdict of an output: what its first Callout or TextCallout says, which
 * the output node's header carries too (card E2 of the output-nodes plan), so
 * that a node on a far-off corner of the canvas says "3 tests fail" before it
 * is opened. Read from the program the kit parsed (`KitView`'s `onParseResult`),
 * never from the text: nothing here loads the kit, so the node, which is in the
 * main chunk, may use it.
 */
export interface Verdict {
  tone: Tone;
  /** What the Callout says: its title, or, for one with no title, its description, as one line of plain words. */
  text: string;
  /**
   * What the node's header says of it: the title, or the first clause of a description (up to its first full stop, colon or
   * dash), cut at a word when still long. The header's line holds who showed the output after it, and a whole sentence there
   * is cut mid-phrase and leaves no room for the name; the full words are in `text`, which the header's tooltip carries.
   */
  head: string;
}

type Element = { type: "element"; typeName: string; props: Record<string, unknown> };
const isElement = (value: unknown): value is Element => typeof value === "object" && value !== null && (value as { type?: unknown }).type === "element";
const isCallout = (value: unknown): value is Element => isElement(value) && (value.typeName === "Callout" || value.typeName === "TextCallout");

/** The kit's variants as the app's tones: `error` and `danger` are both the danger look; a TextCallout with none is neutral. */
const TONE_OF: Record<string, Tone> = { info: "info", success: "success", warning: "warning", error: "danger", danger: "danger", neutral: "neutral" };

const MAX_CHARS = 200;

/** Inline Markdown as plain words, on one line: a header's line has no room for emphasis, links or code. */
const plain = (text: string) =>
  text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_`~]+/g, "")
    .replace(/\s+/g, " ")
    .trim();

const clip = (text: string) => (text.length > MAX_CHARS ? `${text.slice(0, MAX_CHARS - 1)}…` : text);

/** Longest a header's verdict goes before it is cut at a word: a 36 px header at a node's narrowest keeps "· From <agent>" beside it. */
export const HEAD_CHARS = 48;

/** The words up to the first full stop, colon, semicolon or dash that ends a clause, cut at a word when longer than `HEAD_CHARS`. */
export function headOf(text: string, clause: boolean): string {
  const first = clause ? (text.split(/(?<=[.!?])\s|[:;]\s|\s[—–]\s/)[0] ?? text) : text;
  const head = first.replace(/[.:;,\s]+$/, "") || text;
  if (head.length <= HEAD_CHARS) return head;
  const cut = head.slice(0, HEAD_CHARS);
  const space = cut.lastIndexOf(" ");
  return `${(space > HEAD_CHARS / 2 ? cut.slice(0, space) : cut).replace(/[.:;,\s]+$/, "")}…`;
}

/** The first Callout or TextCallout among the root Stack's children (or the root itself, when it is one); null when there is none, or it says nothing. */
export function verdictOf(result: ParseResult | null | undefined): Verdict | null {
  const root: unknown = result?.root;
  const found = isCallout(root) ? root : isElement(root) && root.typeName === "Stack" && Array.isArray(root.props.children) ? root.props.children.find(isCallout) : undefined;
  if (!found) return null;
  const title = typeof found.props.title === "string" ? plain(found.props.title) : "";
  const description = typeof found.props.description === "string" ? plain(found.props.description) : "";
  const text = clip(title || description);
  if (!text) return null;
  const head = headOf(text, !title);
  const variant = typeof found.props.variant === "string" ? found.props.variant : "neutral";
  return { tone: TONE_OF[variant] ?? "neutral", text, head };
}

/** Whether two verdicts are the same, so a program read again does not draw the header again. */
export const sameVerdict = (a: Verdict | null, b: Verdict | null) => a === b || (a !== null && b !== null && a.tone === b.tone && a.text === b.text && a.head === b.head);
