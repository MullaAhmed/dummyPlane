// The rows of the agents that are no chat (Codex, Gemini and Fleet agents on the canvas), in the page's list. The app says
// them (src/chat/list/otherAgents.ts): the engine has no thread for them, so they are no thread of the page's, and none of
// its chat actions (archive, settle, rename) reaches them. A press goes to the card. Put in the list by the Sidebar.tsx
// patch, through the bridge.
import { inFamilyOrder } from "./families";

export interface OtherRow {
  id: string;
  name: string;
  cli: string;
  mark: string;
  state: string;
  tone: string;
  doing?: string;
  parent?: string;
}

export interface OtherWords {
  title: string;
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

/** Only what asks for the person takes a colour, as the chats' rows (`./needsYou.ts`). */
const INK: Record<string, string> = { waiting: "text-amber-600 dark:text-amber-300/90", failed: "text-red-600 dark:text-red-300/90" };

function span(doc: Document, className: string, text: string): HTMLElement {
  const one = doc.createElement("span");
  one.className = className;
  one.textContent = text;
  return one;
}

/** Draws them in `at`. `press`: shows an agent's card, or null where there is no canvas beside the page. */
export function drawAgentRows(at: HTMLElement, rows: readonly OtherRow[], query: string, words: OtherWords, press: ((id: string) => void) | null) {
  const found = rowsFound(rows, query);
  // Nothing to say again: the rows are not replaced under the pointer or the keyboard.
  const drawn = JSON.stringify([found, words]);
  if (at.dataset.dpDrawn === drawn) return;
  at.dataset.dpDrawn = drawn;
  const doc = at.ownerDocument;
  const focused = (doc.activeElement as HTMLElement | null)?.dataset.dpAgent;
  at.replaceChildren();
  if (found.length === 0) return;
  at.append(span(doc, "block px-2 pt-2 pb-1 text-2xs font-medium text-sidebar-muted-foreground", words.title));
  const list = doc.createElement("ul");
  list.className = "flex flex-col gap-px";
  list.setAttribute("aria-label", words.title);
  const ids = new Set(found.map((row) => row.id));
  for (const row of found) {
    const button = doc.createElement("button");
    button.type = "button";
    button.dataset.dpAgent = row.id;
    button.dataset.dpTone = row.tone;
    button.className = "flex w-full cursor-pointer flex-col gap-0.5 rounded-md px-2 py-1.5 text-left text-xs outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";
    if (row.parent && ids.has(row.parent)) button.style.paddingLeft = "1.25rem";
    const top = span(doc, "flex w-full items-center gap-1.5", "");
    const mark = span(doc, "flex shrink-0", "");
    mark.title = row.cli;
    // The app's own drawing of the CLI's mark (the frame's parent, or this page's own server): never a chat's words.
    mark.innerHTML = row.mark;
    top.append(mark, span(doc, "min-w-0 flex-1 truncate font-medium text-sidebar-foreground", row.name), span(doc, `shrink-0 ${INK[row.tone] ?? "text-sidebar-muted-foreground"}`, row.state));
    button.append(top);
    if (row.doing) button.append(span(doc, "truncate text-sidebar-muted-foreground", row.doing));
    const note = span(doc, "text-sidebar-muted-foreground", "");
    note.setAttribute("role", "status");
    button.append(note);
    // In a browser the press says why nothing opens.
    button.addEventListener("click", () => (press ? press(row.id) : (note.textContent = words.elsewhere)));
    const item = doc.createElement("li");
    item.append(button);
    list.append(item);
  }
  at.append(list);
  if (focused) list.querySelector<HTMLElement>(`[data-dp-agent="${CSS.escape(focused)}"]`)?.focus();
}
