import type { AgentId } from "@/ipc/pty";

/**
 * Gemini CLI's and Grok Build's questions, read off their screens (`./dialogScreen`). Neither names its keys in a footer
 * the way Claude's and Codex's do, so a question is found by its options: a numbered list at the bottom of the screen
 * whose words are the CLI's own. Read from the sources of both (Gemini CLI 0.73's `ToolConfirmationMessage`,
 * `FolderTrustDialog` and `AuthDialog`; Grok Build's `permission_view.rs` and welcome screen), not seen on a screen:
 * neither CLI is installed on the build machine. Each row is drawn again in Claude's shape ("❯ 1. Allow once",
 * "2. No"), so the readers of options, cursor and number are the ones every CLI shares.
 */
interface Anchored {
  /** An option row as drawn: its marker, if any, and its words. Group 1: the cursor (when this CLI draws one). */
  row: RegExp;
  /** Words only this CLI's options have: a numbered list in a turn's answer is no dialog. */
  known: RegExp;
}

const ANCHORED: Partial<Record<AgentId, Anchored>> = {
  // `● 1. Allow once`, then `  2. Allow for this session`: its RadioButtonSelect, numbered.
  gemini: {
    row: /^(?:([●◉○◯])\s*)?(\d+)\.\s+(\S.*)$/,
    known: /allow once|trust folder|don'?t trust|sign in with google|use gemini api key|vertex ai|no, suggest changes/i,
  },
  // `1 (●) Yes, proceed`, then `2 (○) No`: the shortcut, the marker, the label.
  grok: {
    row: /^([0-9a-z])\s+\(([●○])\)\s+(\S.*)$/,
    known: /yes, proceed|allow once|reject once|always allow:|never allow:|allow all edits|no, reject|enable always-approve/i,
  },
};

/** Grok's folder question, before any session: "y Yes, proceed" and "n No, quit" under it (`views/welcome/mod.rs`). */
const GROK_TRUST = /do you trust the contents of this directory/i;
const GROK_TRUST_ROWS = [/yes, proceed/i, /no, quit/i];

/** How many non-blank lines may stand under the last option: a box's edge, a hint. */
const UNDER = 4;
/** How far above its options a dialog's first line may be. */
const MAX_DIALOG_LINES = 30;
/** A turn's line (Gemini's `✦`, Grok's `●`): what the dialog stands under is the conversation, never its words. */
const TURN = /^[●✦⏺]\s/;
/** A rounded box's edges: its top and bottom lines. */
const BOX_TOP = /^[╭┌]/;
const BOX_EDGE = /^[╭╰┌└][─━╌]*[╮╯┐┘]?$|^[─━╌]{8,}$/;

/** A line without its box's sides, its spaces folded. */
const tidy = (line: string) => line.replace(/^[│┃]\s?/, "").replace(/\s?[│┃]$/, "").replace(/\s+/g, " ").trim();

/** Whether `agent` is read by its options (`anchoredBody`). */
export const isAnchored = (agent: AgentId): boolean => agent in ANCHORED;

/** The row of `line` in Claude's shape ("❯ 1. Allow once"), or null when it is no row of `agent`. */
function canonicalRow(reader: Anchored, line: string, at: number): { text: string; selected: boolean } | null {
  const found = reader.row.exec(line);
  if (!found) return null;
  // Gemini: marker, number, label. Grok: shortcut, marker, label.
  const gemini = /^\d+$/.test(found[2]);
  const marker = gemini ? found[1] : found[2];
  const selected = marker === "●" || marker === "◉";
  const number = gemini ? Number(found[2]) : at;
  if (number !== at) return null;
  return { text: `${selected ? "❯ " : ""}${number}. ${found[3]}`, selected };
}

/**
 * The lines of the question at the bottom of `screen`, with its options in Claude's shape and a blank line before
 * them, or null when the screen ends on none. Grok's folder question has no option rows to anchor on: it is found by
 * its words.
 */
export function anchoredBody(screen: string, agent: AgentId): string[] | null {
  const reader = ANCHORED[agent];
  if (!reader) return null;
  const lines = screen.split("\n").map(tidy);
  const trust = agent === "grok" ? grokTrust(lines) : null;
  if (trust) return trust;
  // The last option row, within a few lines of the bottom.
  let last = -1;
  for (let i = lines.length - 1, under = 0; i >= 0 && under <= UNDER; i--) {
    if (!lines[i] || BOX_EDGE.test(lines[i])) continue;
    if (reader.row.test(lines[i])) {
      last = i;
      break;
    }
    under++;
  }
  if (last === -1) return null;
  // Its block of rows, upward, numbered 1, 2, 3…
  let first = last;
  while (first > 0 && reader.row.test(lines[first - 1])) first--;
  const rows: string[] = [];
  for (let i = first; i <= last; i++) {
    const row = canonicalRow(reader, lines[i], i - first + 1);
    if (!row) return null;
    rows.push(row.text);
  }
  if (rows.length < 2 || !reader.known.test(rows.join("\n"))) return null;
  // What it asks, above: up to the top of its box.
  let start = first;
  for (let i = first - 1; i >= Math.max(0, first - MAX_DIALOG_LINES); i--) {
    if (BOX_TOP.test(lines[i]) || TURN.test(lines[i])) break;
    start = i;
  }
  const above = lines.slice(start, first).filter((line) => !BOX_EDGE.test(line));
  while (above.length > 0 && !above[above.length - 1]) above.pop();
  // A list with nothing above it asks nothing.
  return above.length === 0 ? null : [...above, "", ...rows];
}

/** Grok's folder question: its line, the folder under it, and the two answers it draws, numbered. */
function grokTrust(lines: readonly string[]): string[] | null {
  const tail = lines.slice(-24);
  const at = tail.findIndex((line) => GROK_TRUST.test(line));
  if (at === -1) return null;
  const rest = tail.slice(at);
  if (!GROK_TRUST_ROWS.every((words) => rest.some((line) => words.test(line)))) return null;
  const folder = rest.slice(1).find(Boolean);
  const body = [rest[0].replace(/\?.*$/, "?")];
  if (folder && !GROK_TRUST_ROWS.some((words) => words.test(folder)) && !/^grok build may/i.test(folder)) body.push(folder);
  return [...body, "", "1. Yes, proceed", "2. No, quit"];
}
