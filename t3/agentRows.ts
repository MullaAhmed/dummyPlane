// The rows of the agents that are no chat (Codex, Gemini and Fleet agents on the canvas), in the page's list. The app says
// them (src/chat/list/otherAgents.ts): the engine has no thread for them, so they are no thread of the page's, and none of
// its chat actions (archive, settle, rename) reaches them. A press goes to the card. Put in the list by the Sidebar.tsx
// patch, through the bridge. A row is drawn as a chat's (the SidebarThreadRow.tsx patch): one list, one design.
import { inFamilyOrder } from "./families";
import { inkOf, markOf } from "./needsYou";
import type { DotState } from "../src/nodes/terminal/StatusDot";

export interface OtherRow {
  id: string;
  name: string;
  cli: string;
  mark: string;
  state: string;
  tone: string;
  /** The dot its card shows for that state. */
  dot: DotState;
  doing?: string;
  parent?: string;
  /** Its project's name, of another project than the one open. */
  project?: string;
}

export interface OtherWords {
  title: string;
  /** The heading over the chats, under these rows. */
  chats: string;
  /** Said in a browser, which has no canvas to show: a press there says where the agent is. */
  elsewhere: string;
}

/** Those a search finds (name, CLI, work), each family in the order of its tree (`./families.ts`). */
export function rowsFound(rows: readonly OtherRow[], query: string): readonly OtherRow[] {
  const sought = query.trim().toLocaleLowerCase();
  const found = sought ? rows.filter((row) => [row.name, row.cli, row.doing ?? ""].some((text) => text.toLocaleLowerCase().includes(sought))) : rows;
  const parents = new Map(found.flatMap((row) => (row.parent ? [[row.id, row.parent] as const] : [])));
  return inFamilyOrder(found.map((row) => ({ ...row, group: { id: "all" } })), parents);
}

function span(doc: Document, className: string, text: string): HTMLElement {
  const one = doc.createElement("span");
  one.className = className;
  one.textContent = text;
  return one;
}

const heading = (doc: Document, above: string, text: string) => span(doc, `block px-2 ${above} pb-1 text-2xs font-medium text-sidebar-muted-foreground`, text);

/**
 * Draws them in `at`. `press`: shows an agent's card, or null where there is no canvas beside the page. `chats`: whether
 * chats are listed under them, which then get their heading.
 */
export function drawAgentRows(at: HTMLElement, rows: readonly OtherRow[], query: string, words: OtherWords, press: ((id: string) => void) | null, chats = true) {
  const found = rowsFound(rows, query);
  // Nothing to say again: the rows are not replaced under the pointer or the keyboard.
  const drawn = JSON.stringify([found, words, chats]);
  if (at.dataset.dpDrawn === drawn) return;
  at.dataset.dpDrawn = drawn;
  const doc = at.ownerDocument;
  const focused = (doc.activeElement as HTMLElement | null)?.dataset.dpAgent;
  at.replaceChildren();
  if (found.length === 0) return;
  at.append(heading(doc, "pt-2", words.title));
  const list = doc.createElement("ul");
  list.className = "flex flex-col";
  list.setAttribute("aria-label", words.title);
  const ids = new Set(found.map((row) => row.id));
  for (const row of found) {
    const button = doc.createElement("button");
    button.type = "button";
    button.dataset.dpAgent = row.id;
    button.dataset.dpTone = row.tone;
    button.className = "flex w-full cursor-pointer flex-col rounded-md px-(--sidebar-row-content-inset) py-(--sidebar-content-inset) text-left outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";
    const top = span(doc, "flex h-5 w-full min-w-0 items-center gap-1.5", "");
    const dot = span(doc, `inline-flex w-3.5 shrink-0 items-center justify-center ${markOf(row.dot)}`, "");
    dot.setAttribute("aria-hidden", "true");
    dot.dataset.dpDot = "";
    const mark = span(doc, "flex w-3.5 shrink-0 justify-center", "");
    mark.title = row.cli;
    // The app's own drawing of the CLI's mark (the frame's parent, or this page's own server): never a chat's words.
    mark.innerHTML = row.mark;
    top.append(dot, mark, span(doc, "dp-text-ui min-w-0 flex-1 truncate text-sm font-medium text-sidebar-foreground", row.name), span(doc, `shrink-0 text-xs font-medium ${inkOf(row.dot)}`, row.state));
    button.append(top);
    if (row.doing || row.project) {
      // From the name's left edge.
      const under = span(doc, "mt-0.5 flex min-h-4 w-full min-w-0 items-center gap-1.5 ps-10 text-xs text-secondary-label", "");
      if (row.doing) under.append(span(doc, "min-w-0 truncate", row.doing));
      if (row.project) under.append(span(doc, "ms-auto max-w-[45%] shrink-0 truncate", row.project));
      button.append(under);
    }
    const note = span(doc, "ps-10 text-xs text-secondary-label", "");
    note.setAttribute("role", "status");
    button.append(note);
    // In a browser the press says why nothing opens.
    button.addEventListener("click", () => (press ? press(row.id) : (note.textContent = words.elsewhere)));
    const item = doc.createElement("li");
    // A sub-agent keeps its family's indent, as a chat's row does.
    item.className = row.parent && ids.has(row.parent) ? "py-0.5 ps-5" : "py-0.5";
    item.append(button);
    list.append(item);
  }
  at.append(list);
  if (chats) at.append(heading(doc, "pt-3", words.chats));
  if (focused) list.querySelector<HTMLElement>(`[data-dp-agent="${CSS.escape(focused)}"]`)?.focus();
}
