import type { AgentId } from "@/ipc/pty";

/**
 * Whether an agent ended its turn asking the user something, read from its screen: nothing else says what it said
 * last (its hooks tell that a turn ended, never its words). Read once its turn has ended (`./dispatch`), from the
 * lines above its CLI's prompt: its last message, and in it the last paragraph, which ends on a question or on the
 * choices it offers. A courtesy question ("Anything else?") asks nothing to decide. The text is the agent's
 * terminal's: untrusted, handed to the Decider as data.
 */

/** The longest text handed over: the end of its last message, where the question is. */
export const MAX_ASKED = 600;
/** How far up a message is read when its start is off the screen. */
const MAX_MESSAGE_LINES = 20;

/** Claude's rule over and under its prompt box. */
const RULE = /^[─━]{8,}/;
/** Where a message starts: Claude's ⏺, Codex's •, Gemini's ✦. */
const BULLET = /^\s*(⏺|●|•|✦)\s?/;
/** What Claude writes under a turn that ended ("✻ Worked for 1m 3s"), and its hints under the prompt. */
const STATUS = /^\s*([✻✶✳✢✽·*]\s+\S+\s+(for|in)\s+\d|⏵|\?\s+for shortcuts)/;
/** A choice offered: "1. …", "a) …", "- …", "(b) …". */
const OPTION = /^\s*(\d+[.)]|[a-hA-H][.)]|\([a-hA-H0-9]\)|[-*•])\s+\S/;
/** What closes a sentence's question mark in Markdown: emphasis, code, a quote, a bracket. */
const CLOSERS = /[*_`"'”’)\]\s]+$/;
/** A question that asks nothing to decide: the agent is done and offers more. */
const COURTESY = /\b(anything|something) (else|more)\b|\bany (other|more|further) questions\b|\blet me know\b|\bwhat (else )?(would|do) you (like|want)( me)? to do( next)?\b|\bhow (else )?can i help\b|\bneed anything\b/i;

/** The lines above the CLI's prompt, or the whole screen when it is not drawn where expected. */
function aboveThePrompt(lines: string[], cli: AgentId): string[] {
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (cli === "claude" && line.startsWith("❯") && i > 0 && RULE.test(lines[i - 1].trim())) return lines.slice(0, i - 1);
    if (cli === "codex" && line.startsWith("›")) return lines.slice(0, i);
    if (cli === "gemini" && line.includes("Type your message")) {
      let top = i;
      while (top > 0 && /^[╭│]/.test(lines[top - 1].trim())) top--;
      return lines.slice(0, top);
    }
  }
  return lines;
}

/** The last message on screen: from its bullet down, or its last lines when its start scrolled off. */
function lastMessage(lines: string[]): string[] {
  let end = lines.length;
  while (end > 0 && (!lines[end - 1].trim() || STATUS.test(lines[end - 1]))) end--;
  const kept = lines.slice(0, end);
  for (let i = kept.length - 1; i >= Math.max(0, kept.length - MAX_MESSAGE_LINES); i--) {
    if (BULLET.test(kept[i])) return [kept[i].replace(BULLET, ""), ...kept.slice(i + 1)];
  }
  return kept.slice(-MAX_MESSAGE_LINES);
}

/** The agent's last message on its screen, as its lines read there: what its turn ended on (`@/shell/askedAlert`). */
export function lastMessageOnScreen(screen: string, cli: AgentId): string {
  return lastMessage(aboveThePrompt(screen.split(/\r?\n/), cli)).join("\n");
}

/** The question marks of a text that end a sentence, each with its sentence. */
function questions(text: string): string[] {
  return text.match(/[^.!?\n]*\?/g)?.map((q) => q.trim()) ?? [];
}

const endsAsking = (line: string) => line.replace(CLOSERS, "").endsWith("?");

/**
 * Whether the paragraph `lines` asks: its last line ends on a question, or a line that does is followed only by the
 * choices it offers (an option's wrapped lines indented under it). A courtesy question alone does not count.
 */
function asks(paragraph: string[], before: string[]): boolean {
  const real = (text: string) => questions(text).some((q) => !COURTESY.test(q));
  const last = paragraph[paragraph.length - 1] ?? "";
  if (endsAsking(last)) return real(paragraph.join(" "));
  // A question, then its choices.
  for (let q = paragraph.length - 2; q >= 0; q--) {
    if (!endsAsking(paragraph[q]) && !/:\s*$/.test(paragraph[q])) continue;
    const rest = paragraph.slice(q + 1);
    const choices = rest.every((line, i) => OPTION.test(line) || (i > 0 && /^\s{3,}\S/.test(line)));
    if (choices && rest.some((line) => OPTION.test(line))) return endsAsking(paragraph[q]) ? real(paragraph[q]) : real(before.join(" "));
    break;
  }
  // Its choices alone, the question in the paragraph above.
  if (paragraph.every((line, i) => OPTION.test(line) || (i > 0 && /^\s{3,}\S/.test(line))) && before.length > 0) {
    const above = before[before.length - 1];
    return endsAsking(above) && real(above);
  }
  return false;
}

/**
 * The question of what `askedAtTurnEnd` read, as its words alone: the last paragraph that asks and the one above it,
 * the choices under it included, without case or punctuation. Two turns that ask the same read the same, however they
 * were wrapped. The paragraph above tells apart what a closing line alone does not ("Do you agree with all three?").
 */
export function questionKey(words: string): string {
  const paragraphs = words.split("\n");
  let from = paragraphs.length - 1;
  while (from > 0 && !paragraphs[from].includes("?")) from--;
  return paragraphs.slice(Math.max(0, from - 1)).join(" ").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/**
 * What an agent's screen says it asked at the end of its turn, its last message's end as plain text; null when its
 * last words ask nothing, or nothing is read.
 */
export function askedAtTurnEnd(screen: string, cli: AgentId): string | null {
  const message = lastMessage(aboveThePrompt(screen.split(/\r?\n/), cli));
  const paragraphs: string[][] = [[]];
  for (const line of message) {
    if (line.trim()) paragraphs[paragraphs.length - 1].push(line.trimEnd());
    else if (paragraphs[paragraphs.length - 1].length > 0) paragraphs.push([]);
  }
  const filled = paragraphs.filter((p) => p.length > 0);
  const last = filled[filled.length - 1];
  if (!last || !asks(last, filled[filled.length - 2] ?? [])) return null;
  const text = filled.map((p) => p.map((line) => line.trim()).join(" ")).join("\n");
  return text.length > MAX_ASKED ? `…${text.slice(text.length - MAX_ASKED + 1)}` : text;
}
