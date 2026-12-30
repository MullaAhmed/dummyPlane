// Where a chat at work stands in a list of chats: the Chat view's page (t3/bridge.ts) and the app's own list
// (./inbox.ts) both read it here. The chat last written to, or last come back, is the first of the list
// (the page's inbox order), and one at work stands among the others (the Working section, which took it out, is off). By
// the engine's times alone it would move while its agent merely works: its turn ends while its background work goes on, or
// a wake or another agent's message starts a new one. So it keeps the place it had when its work began, until the person
// writes to it or it comes back.

/** What a list knows of a chat, of what is read here. */
export interface Placed {
  readonly id: string;
  readonly environmentId?: string;
  readonly createdAt: string;
  readonly unsettledAt?: string | null | undefined;
  /** When the person last gave it a place by hand. */
  readonly activeOrderAt?: string | null | undefined;
  readonly latestRun?: { readonly requestedAt?: string | null } | null | undefined;
  /** When the person last wrote to it: a wake or an agent's message is none. An engine that does not tell leaves it out. */
  readonly latestUserAuthoredMessageAt?: string | null | undefined;
}

const time = (iso: string | null | undefined) => (iso ? Date.parse(iso) || 0 : 0);

/**
 * The moment a chat is placed by: `back`, when it last came back, for one at rest. Each is remembered, for when it works.
 * One already at work when the page is opened is placed by its run's start, as nothing says where it stood.
 */
export function chatPlaces() {
  const kept = new Map<string, { at: number; moved: string | null }>();
  return (chat: Placed, working: boolean, back: number): number => {
    const key = `${chat.environmentId ?? ""}:${chat.id}`;
    const moved = chat.activeOrderAt ?? null;
    const before = kept.get(key);
    const started = time(chat.latestRun?.requestedAt);
    // A place given by hand since is newer than the one remembered, whatever the two clocks say.
    const held = before?.moved === moved ? before.at : started;
    const wrote = chat.latestUserAuthoredMessageAt === undefined ? started : time(chat.latestUserAuthoredMessageAt);
    const at = working ? Math.max(time(chat.createdAt), time(chat.unsettledAt), wrote, held) : back;
    kept.set(key, { at, moved });
    return at;
  };
}
