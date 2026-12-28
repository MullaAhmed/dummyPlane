import type { FeedRow } from "@/engine/feed";
import { asSearched, asShown, type FindPart } from "@/engine/findText";
import { whoSent } from "@/engine/together/sender";
import { visitParts, VISIT_NOTICE } from "@/engine/visits";
import { plainError } from "../plainError";
import type { LiveWords } from "../shown";
import { stepWords } from "../stepWords";

/*
 * What find reads of a chat: the rows' own words, whether they are drawn, folded or neither. Each part has the id its
 * words are drawn under (`data-find`), so a match found here is found again on the page.
 */

const part = (id: string, text: string): FindPart => ({ id, text: asSearched(text) });
const reads = (id: string, markdown: string): FindPart => ({ id, text: asSearched(asShown(markdown)) });

function partsOfRow(row: FeedRow, folder: string): FindPart[] {
  switch (row.kind) {
    case "message": {
      if (row.entry.role === "assistant") return [reads(row.id, row.entry.text)];
      const { sender, note, text } = whoSent(row.entry);
      const said = !sender ? part(row.id, text) : sender.from === "app" ? part(row.id, sender.text) : reads(row.id, sender.text);
      return note ? [part(`${row.id}:note`, note), said] : [said];
    }
    case "work":
      return row.steps.map((step) => {
        const { verb, target } = stepWords(step, folder);
        return part(step.id, `${verb ?? ""} ${target}`);
      });
    case "agents":
      return row.agents.flatMap((agent) => [part(`${agent.id}:title`, agent.title), reads(`${agent.id}:task`, agent.prompt), reads(`${agent.id}:result`, agent.result)]);
    case "plan":
      return row.steps.map((step, i) => part(`${row.id}:${i}`, step.title));
    case "proposal":
      return [reads(row.id, row.markdown)];
    case "request":
      return [part(row.id, row.entry.prompt?.split(/\r?\n/, 1)[0] ?? "")];
    case "notice": {
      if (row.entry.type === VISIT_NOTICE) {
        const { marker, said } = visitParts(row.entry.text);
        return [part(row.id, [marker, ...said.split("\n").map((line) => line.replace(/^> /, ""))].join("\u0000"))];
      }
      // An error the app knows is said in its own words.
      return row.entry.type === "error" && plainError(row.entry.text) ? [] : [part(row.id, row.entry.text)];
    }
  }
}

/** The words of a chat's rows, in their order. A row that did not change is not read again: a long chat is read once. */
export function createReader(folder: string) {
  const known = new WeakMap<FeedRow, FindPart[]>();
  /** `asked`: the request whose card stands over the field, which has no line of its own meanwhile. */
  return (rows: readonly FeedRow[], words?: LiveWords, asked?: string): FindPart[] =>
    rows.flatMap((row) => {
      if (row.kind === "request" && row.entry.requestId === asked) return [];
      // What is being written comes to its row alone (`LiveWords`).
      if (row.kind === "message" && row.entry.streaming) return [reads(row.id, words?.of(row.entry.id) ?? row.entry.text)];
      let parts = known.get(row);
      if (!parts) known.set(row, (parts = partsOfRow(row, folder)));
      return parts;
    });
}
