import { clip, plainText } from "./taskSummary";

/** The longest summary line, in characters: the question preview's. */
export const MAX_SUMMARY = 140;

const ESCAPES = /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)?|[@-_])/g;
/** Controls, and the format and separator characters that can disguise a text or break its line. */
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
/** What starts a Markdown line without being words: a heading's #, a quote's >, a list's bullet or number, a table's |. */
const LINE_MARKERS = /^(?:\s*(?:#{1,6}\s|>|[-*+]\s|\d+[.)]\s|\|))+/;

/**
 * The first line of a summary that says something, as plain text: Markdown
 * marks, code, rules and table separators away, controls and escapes stripped,
 * at most MAX_SUMMARY characters. A summary written in OpenUI Lang arrives
 * here as its Markdown text (`reportTool`). What an alert says of a finish
 * (`@/shell/finishAlert`), and what a blocked agent's question reads as in a line.
 */
export function summaryLine(summary: string): string {
  let inCode = false;
  for (const raw of summary.replace(ESCAPES, "").split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(raw)) {
      inCode = !inCode;
      continue;
    }
    if (inCode) continue;
    const line = plainText(raw.replace(INVISIBLE, " ").replace(LINE_MARKERS, "").replace(/\s*\|\s*$/, ""));
    if (/[\p{L}\p{N}]/u.test(line)) return clip(line, MAX_SUMMARY);
  }
  return "";
}
