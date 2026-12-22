/**
 * A chat's visits to its terminal view (`EngineChat.visits`, `./continueAsChat.ts`), drawn in its conversation as one row
 * each: what its CLI said there is in the session the engine resumes, not in the engine's own records, so the chat would
 * show nothing of it. Placed after the turns that began before it went.
 */
import { messages } from "@/i18n";
import type { TerminalVisit } from "@/nodes/types";
import type { FeedRow } from "./feed";
import { engineMessages } from "./messages";
import type { ChatState } from "./reducer";

/** The notice type of a visit's row: its words are the marker line, then what its transcript holds (`visitParts`). */
export const VISIT_NOTICE = "terminal-visit";

const clock = (iso: string) => {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? iso : at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
};

/** A visit's row's words, as `visitParts` reads them back. */
const wordsOf = (visit: TerminalVisit) => `${messages(engineMessages).terminal.marker(clock(visit.from), clock(visit.to), visit.turns)}${visit.text ? `\n${visit.text}` : ""}`;

/** A visit row's marker line and the words of its turns. */
export function visitParts(text: string): { marker: string; said: string } {
  const at = text.indexOf("\n");
  return at < 0 ? { marker: text, said: "" } : { marker: text.slice(0, at), said: text.slice(at + 1) };
}

/** `rows` with a row for each of `visits` after the turns begun before it went. The same array when there are none. */
export function withVisits(rows: readonly FeedRow[], state: ChatState, visits: readonly TerminalVisit[] | undefined): readonly FeedRow[] {
  if (!visits?.length) return rows;
  const out = [...rows];
  const runs = Object.values(state.runs);
  const isVisit = (row: FeedRow | undefined) => row?.kind === "notice" && row.entry.type === VISIT_NOTICE;
  // In their order: one placed where an earlier one stands comes after it.
  for (let i = 0; i < visits.length; i++) {
    const visit = visits[i];
    const before = runs.filter((run) => run.startedAt !== undefined && run.startedAt < visit.from).reduce((most, run) => Math.max(most, run.ordinal), 0);
    const runOf = (row: FeedRow): number | undefined => ("run" in row ? row.run : "entry" in row ? row.entry.run : undefined);
    let at = out.length;
    // After the last row of a turn begun before; a chat whose turns say no time gets it at the end.
    if (runs.some((run) => run.startedAt !== undefined && run.startedAt >= visit.from)) {
      at = 0;
      out.forEach((row, place) => {
        if (isVisit(row)) return;
        const run = runOf(row);
        if (run !== undefined && run <= before) at = place + 1;
      });
    }
    while (isVisit(out[at])) at++;
    const id = `visit:${visit.from}:${i}`;
    out.splice(at, 0, { kind: "notice", id, entry: { kind: "notice", id, type: VISIT_NOTICE, text: wordsOf(visit), status: "completed", run: before, at: 0 } });
  }
  return out;
}
