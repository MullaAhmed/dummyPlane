// A chat's menu in the view is the card's ⋯: the same rows, under the same names, with the same icons, in the same
// order (docs/design-system.md). The page builds its own rows (threadActionMenu.logic.ts, the header's and a list
// row's); here they are put in that order, with the rows only the app can run among them (src/chat/client/chatMenu.ts).
// A paired browser has no app to ask: it gets the order and why a row is greyed, and none of those rows.
// Read through the bridge (`t3/bridge.ts`, `closingItems`).

/** What the app says of one chat's menu: its own rows, and why a row of the page's is greyed. */
export interface ChatMenu {
  readonly rows?: readonly { readonly id: string; readonly label: string; readonly off?: string; readonly danger?: boolean }[];
  readonly off?: Readonly<Record<string, string>>;
}

export interface MenuRow {
  readonly id: string;
  readonly label: string;
  readonly icon?: string;
  readonly disabled?: boolean;
  readonly separatorBefore?: boolean;
  /** It ends something: in danger ink, as on the card. */
  readonly destructive?: boolean;
  readonly children?: readonly MenuRow[];
  /** Why it is greyed, under its name (the context menu's patch). */
  readonly why?: string;
}

/** A row of the app's, by the id the page's switches know it by. */
export const APP_ROW = "dp-app:";

/** The menu, a hairline between two of these. A row no list names stands before the last. */
const GROUPS: readonly (readonly string[])[] = [
  ["find", "terminal.review", "terminal.note"],
  ["rename", "terminal.duplicate", "new-thread-on-branch"],
  ["pin", "unpin", "settle", "unsettle", "snooze", "unsnooze", "mark-unread", "auto-settle", "groups", "group", "ungroup"],
  ["copy", "terminal.link", "terminal.leaveGroup", "project-settings"],
  ["chat.restart", "chat.compact", "terminal.terminalView", "terminal.terminalViewRemote"],
  ["archive", "chat.stop", "dp-close", "delete"],
];

/** The Copy sub-menu's: the link, the link for agents, then what the page has besides. */
const COPY: readonly string[] = ["copy-thread", "terminal.copyDummyPlaneLink", "copy-thread-id", "copy-branch", "copy-path"];

/** The card's glyphs, by the names the page's context menu knows them by. */
const ICONS: Readonly<Record<string, string>> = {
  find: "search",
  "terminal.review": "file-diff",
  "terminal.note": "sticky-note",
  rename: "pencil",
  "terminal.duplicate": "copy-plus",
  "new-thread-on-branch": "message-square-plus",
  pin: "pin",
  unpin: "pin-off",
  settle: "circle-check",
  unsettle: "rotate-ccw",
  snooze: "moon",
  unsnooze: "sun",
  "mark-unread": "bell-dot",
  "auto-settle": "timer",
  copy: "copy",
  "copy-thread": "link-2",
  "terminal.copyDummyPlaneLink": "waypoints",
  "copy-thread-id": "hash",
  "copy-branch": "git-branch",
  "copy-path": "folder",
  "terminal.link": "link",
  "terminal.leaveGroup": "log-out",
  "project-settings": "settings",
  "chat.restart": "rotate-cw",
  "chat.compact": "shrink",
  "terminal.terminalView": "terminal",
  "terminal.terminalViewRemote": "smartphone",
  archive: "archive",
  "chat.stop": "square",
  "dp-close": "x",
  delete: "trash",
};

/** Not offered: it writes its new words over the chat's name, which only Rename may change. */
const DROPPED: readonly string[] = ["regenerate-title"];

const own = (id: string) => (id.startsWith(APP_ROW) ? id.slice(APP_ROW.length) : id);

export function arranged<T extends MenuRow>(items: readonly T[], menu: ChatMenu | undefined, words: Readonly<Record<string, string>> | undefined): T[] {
  const byApp = new Map<string, MenuRow>(
    (menu?.rows ?? []).map(({ id, label, off, danger }) => [id, { id: APP_ROW + id, label, ...(danger ? { destructive: true } : {}), ...(off === undefined ? {} : { disabled: true, why: off }) }]),
  );
  /** A row as it stands in the menu: its glyph, the card's name, its reason while greyed, and no hairline of its own. */
  const dressed = (row: MenuRow): MenuRow => {
    const id = own(row.id);
    const { separatorBefore: _line, ...rest } = row;
    // Greyed where the card's is, though the page would offer it: Settle of a chat that waits, which the engine refuses.
    const off = menu?.off?.[id];
    const why = off ?? (row.disabled ? row.why : undefined);
    return { ...rest, ...(off === undefined ? {} : { disabled: true }), ...(words?.[id] ? { label: words[id] } : {}), ...(ICONS[id] ? { icon: ICONS[id] } : {}), ...(why ? { why } : {}) };
  };
  const rows = new Map<string, MenuRow>(items.filter((item) => !DROPPED.includes(item.id)).map((item) => [item.id, item]));
  // The page leaves Mark unread out where it cannot be: greyed with why, as every row is.
  const unread = menu?.off?.["mark-unread"];
  if (unread && !rows.has("mark-unread")) rows.set("mark-unread", { id: "mark-unread", label: "Mark unread", disabled: true });
  const copy = rows.get("copy");
  if (copy?.children) {
    const children = new Map(copy.children.map((child) => [child.id, child]));
    const link = byApp.get("terminal.copyDummyPlaneLink");
    if (link) children.set("terminal.copyDummyPlaneLink", link);
    const places = [...COPY, ...[...children.keys()].filter((id) => !COPY.includes(id))];
    rows.set("copy", { ...copy, children: places.flatMap((id) => (children.has(id) ? [dressed(children.get(id)!)] : [])) });
  }
  byApp.delete("terminal.copyDummyPlaneLink");

  const listed = GROUPS.flat();
  const others = [...rows.keys()].filter((id) => !listed.includes(id));
  const groups = [...GROUPS.slice(0, -1), others, GROUPS[GROUPS.length - 1]!];
  let shown = 0;
  return groups.flatMap((group) => {
    const part = group.flatMap((id) => {
      const row = rows.get(id) ?? byApp.get(id);
      return row ? [dressed(row)] : [];
    });
    if (part.length === 0) return [];
    shown += 1;
    return part.map((row, at) => (shown > 1 && at === 0 ? { ...row, separatorBefore: true } : row)) as T[];
  });
}
