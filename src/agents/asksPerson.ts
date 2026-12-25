/**
 * Does a turn end on a question for the person? The rule, on the last message of a top agent: its last paragraph
 * asks. A paragraph asks when one of its sentences ends with a question mark, or asks in so many words ("let me know
 * whether", "please confirm", "waiting for your go-ahead"). A list of options after a question counts as part of it.
 * Not counted: a question mark in code (fenced or inline), in a quotation or a quoted block, in a link, a heading or a
 * table; a question the agent answers itself ("Why? Because..."); a stock closer ("Anything else?", "Let me know if
 * you have any questions"). Wrong one time too often is better than never, but not for every status report.
 */

/** The longest the first words of a question may be in a notification. */
export const MAX_ASKED = 60;

const FENCE = /^\s*(```|~~~)/;
const LIST_ITEM = /^\s*([-*+]|\d+[.)])\s+/;
const HEADING = /^\s{0,3}#{1,6}\s/;
const QUOTE_LINE = /^\s*>/;
const TABLE_LINE = /^\s*\|/;

/** A question the agent answers in the next sentence: rhetorical. */
const ANSWERED = /^(because|the answer|answer:|simple:|turns out)\b/i;

/** Polite closers: they ask nothing that holds the agent. */
const CLOSERS = [
  /^(is there )?(anything|something) else\b/i,
  /^any (other |more |further )?(questions|thoughts|feedback)\b/i,
  /^(do you )?need anything else\b/i,
  /^(want|would you like) me to (do|help with|look at) anything else\b/i,
  /^(can|may|shall) i help (you )?with anything else\b/i,
  /^what else\b/i,
  /^let me know if (you )?(have|need|want) (any|anything)\b/i,
  /^let me know if (there'?s|there is) anything\b/i,
  /^(feel free|happy) to\b/i,
];

/** Asking in so many words, with no question mark. */
const ASKS_IN_WORDS = [
  /^(please\s+)?(let me know|tell me)\s+(which|whether|what|how|when|where|if (you|i)('d| would)?\s*(want|prefer|like|should)|if (it'?s|that'?s|this is) (ok|okay|fine|alright)|if i should|if you agree|yes or no)/i,
  /^(please\s+)?(confirm|choose|pick|approve|decide)\b/i,
  /\b(waiting|wait) (for|on) your (answer|go-ahead|approval|decision|reply|call|ok|okay|yes|input|choice)\b/i,
  /\b(awaiting) your (answer|go-ahead|approval|decision|reply|call|input|choice)\b/i,
  /^i need (your|you to)\b/i,
  /^your (call|choice|decision)\b/i,
];

/** Markdown marks around words, so a sentence reads plain. */
function plain(text: string): string {
  return text
    .replace(/\*\*|__|(?<!\w)[*_](?=\S)|(?<=\S)[*_](?!\w)/g, "")
    .replace(LIST_ITEM, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** The message with what never asks taken out: code, quotations, links, headings, tables, quoted blocks. */
function asked(text: string): string[] {
  const out: string[] = [];
  let fenced = false;
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    if (FENCE.test(raw)) {
      fenced = !fenced;
      out.push("");
      continue;
    }
    if (fenced || QUOTE_LINE.test(raw) || TABLE_LINE.test(raw) || HEADING.test(raw)) {
      // A blank in its place: a heading or a block ends the paragraph before it.
      out.push("");
      continue;
    }
    out.push(
      raw
        .replace(/`[^`]*`/g, "…")
        .replace(/\bhttps?:\/\/\S+/g, "…")
        .replace(/"[^"\n]{0,200}"|\u201c[^\u201d\n]{0,200}\u201d|\u00ab[^\u00bb\n]{0,200}\u00bb/g, "…"),
    );
  }
  return out;
}

/** The paragraphs, last first, each its lines. */
function paragraphs(lines: string[]): string[][] {
  const all: string[][] = [];
  let current: string[] = [];
  for (const line of lines) {
    if (line.trim() === "") {
      if (current.length > 0) all.push(current);
      current = [];
    } else current.push(line);
  }
  if (current.length > 0) all.push(current);
  return all.reverse();
}

/** A paragraph's lines joined where they were only wrapped: a list's items stay lines of their own. */
function unwrapped(paragraph: string[]): string[] {
  const lines: string[] = [];
  for (const line of paragraph) {
    if (lines.length > 0 && !LIST_ITEM.test(line)) lines[lines.length - 1] += ` ${line.trim()}`;
    else lines.push(line);
  }
  return lines;
}

function sentences(paragraph: string[]): string[] {
  // A list's items are sentences of their own, even with no full stop.
  return unwrapped(paragraph)
    .flatMap((line) => line.split(/(?<=[.!?…:])\s+(?=\S)/))
    .map(plain)
    .filter((s) => s.length > 0);
}

const isClosing = (sentence: string) => CLOSERS.some((rule) => rule.test(sentence));

/** The sentence of a paragraph that asks, or null. */
function askingSentence(paragraph: string[]): string | null {
  const list = sentences(paragraph);
  for (let i = list.length - 1; i >= 0; i--) {
    const sentence = list[i];
    if (isClosing(sentence)) continue;
    if (/\?[)\]"'\u201d]*$/.test(sentence)) {
      if (list[i + 1] && ANSWERED.test(list[i + 1])) continue;
      return sentence;
    }
    if (ASKS_IN_WORDS.some((rule) => rule.test(sentence))) return sentence;
  }
  return null;
}

const isList = (paragraph: string[]) => paragraph.every((line) => LIST_ITEM.test(line) || /^\s{2,}\S/.test(line));

/**
 * The question the message ends on, as one plain sentence, or null when it ends on none. Its last paragraph asks; or
 * its last paragraph is a list of options and the one before it asks.
 */
export function endsOnQuestion(text: string): string | null {
  const [last, before] = paragraphs(asked(text));
  if (!last) return null;
  const own = askingSentence(last);
  if (own) return own;
  if (before && isList(last)) return askingSentence(before);
  return null;
}

/**
 * What the message ends on, as it was written (Markdown and all): the paragraph that asks, with its list of options when
 * they follow it. Null when it ends on no question (`endsOnQuestion`).
 */
export function askingPart(text: string): string | null {
  if (endsOnQuestion(text) === null) return null;
  const written = text.replace(/\r\n?/g, "\n").split("\n");
  // The same lines, what never asks blanked: a paragraph's place in one is its place in the other.
  const lines = asked(text);
  const above = (from: number) => {
    let end = from;
    while (end >= 0 && lines[end].trim() === "") end--;
    let start = end;
    while (start > 0 && lines[start - 1].trim() !== "") start--;
    return { start, end };
  };
  const last = above(lines.length - 1);
  const start = askingSentence(lines.slice(last.start, last.end + 1)) !== null ? last.start : above(last.start - 1).start;
  return written.slice(start, last.end + 1).join("\n").trim();
}

const OPENS_YES_NO = /^(?:(?:so|and|also|then|ok|okay|now|if so|before i (?:do|start|go on)),?\s+)?(?:should|shall|may|can|could|do|does|did|is|are|am|will|would|has|have|want me to|ready (?:to|for)|ok(?:ay)? (?:to|if|with))\b/i;

/** Yes or No answers it whole: one question that opens as such, with no choice in it ("or", a list, a second question). */
export function isYesOrNo(question: string, part: string): boolean {
  if (!/\?[)\]"'\u201d]*$/.test(question) || !OPENS_YES_NO.test(question) || /\bor\b(?!\s+not\b)/i.test(question)) return false;
  const lines = asked(part);
  return !lines.some((line) => LIST_ITEM.test(line)) && (lines.join(" ").match(/\?/g) ?? []).length === 1;
}

/**
 * The first words of a question, for a notification that may show on a lock screen: one line, no code, no
 * secret-looking token, at most MAX_ASKED characters, cut on a word.
 */
export function askedWords(question: string, max = MAX_ASKED): string {
  const line = question
    .replace(/`[^`]*`/g, "…")
    .replace(/\b[A-Za-z0-9][A-Za-z0-9_-]{23,}\b/g, "…")
    .replace(/\s+/g, " ")
    .trim();
  if (line.length <= max) return line;
  const cut = line.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}
