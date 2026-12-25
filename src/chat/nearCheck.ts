import { logInfo } from "@/app/log";
import { chatStore } from "@/engine/chatStore";
import { farStore } from "@/nodes/far/farZoom";
import { redrawCard } from "./redraw";

/**
 * A chat card seen to be empty once it came near (the user, 2026-12-24: "when i zoom in there is nothing there"), which
 * no rig made again: a second after a card comes near (zoomed in on, panned to, first shown) the page's own state is
 * looked at, no pixels. All well, nothing is said. A chat with messages whose log shows none, or has no size, or is
 * scrolled past its end, writes one line to the app's log (ids and figures, never the chat's words), is put right once
 * (laid out again, else drawn anew) and a second line says whether that did it. At most once per card and minute. What
 * the page cannot see (rows there, but not painted) is the card menu's Draw again (`redrawByHand`).
 */

/** How long after coming near a card is looked at: what a zoom or a jump draws has come by then. */
export const LOOK_AFTER_MS = 1000;
/** A card is put right at most once in this while: a fault that comes back is said again a minute later. */
export const ONCE_PER_MS = 60_000;

/** The link states in which a chat shows its conversation (`talks`, ./ChatLinkPane.tsx). */
const TALKING = new Set(["ready", "reconnecting", "removed"]);

/** What the page says of a chat card's conversation: figures only. */
export interface FeedFacts {
  /** What the chat holds (messages, steps, lines). */
  entries: number;
  /** The conversation's blocks drawn, and those of them in the log's box. */
  blocks: number;
  inBox: number;
  /** The log's box, in CSS px. */
  width: number;
  height: number;
  visible: boolean;
  scrollTop: number;
  /** The furthest its scroll goes. */
  scrollMax: number;
  /** How long it was far or out of view before it came near; null for its first showing. */
  awayMs: number | null;
  link: string;
}

export type Fault = "no rows drawn" | "no size" | "scroll past its end" | "no rows in sight";

/** Not hidden: a card's far card hides it by opacity (index.css). */
const seen = (card: HTMLElement) => card.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) !== false;

/** The log of `card` read: null when it shows no conversation (a link pane, a card being made). */
export function readFeed(card: HTMLElement): Pick<FeedFacts, "blocks" | "inBox" | "width" | "height" | "visible" | "scrollTop" | "scrollMax"> | null {
  const log = card.querySelector<HTMLElement>('[role="log"]');
  if (!log) return null;
  const box = log.getBoundingClientRect();
  const blocks = log.querySelectorAll<HTMLElement>("[data-feed-block]");
  let inBox = 0;
  // From the newest up, to the first wholly above the box: a long chat's thousands of rows are not each measured.
  for (let i = blocks.length - 1; i >= 0; i--) {
    const at = blocks[i].getBoundingClientRect();
    if (at.bottom <= box.top) break;
    if (at.height > 0 && at.top < box.bottom) inBox++;
  }
  return {
    blocks: blocks.length,
    inBox,
    width: Math.round(log.clientWidth),
    height: Math.round(log.clientHeight),
    // Hidden by its far card, by `display: none` or `content-visibility` above it: not looked at.
    visible: seen(card),
    scrollTop: Math.round(log.scrollTop),
    scrollMax: Math.max(0, Math.round(log.scrollHeight - log.clientHeight)),
  };
}

/** What is wrong with a conversation that should show: null when nothing is, or nothing should show. */
export function faultOf(facts: FeedFacts): Fault | null {
  if (!facts.visible || facts.entries === 0 || !TALKING.has(facts.link)) return null;
  if (facts.width < 1 || facts.height < 1) return "no size";
  if (facts.blocks === 0) return "no rows drawn";
  if (facts.scrollTop > facts.scrollMax + 2) return "scroll past its end";
  if (facts.inBox === 0) return "no rows in sight";
  return null;
}

/** The facts of chat `nodeId`'s card `card` now; null when it shows no conversation. */
export function factsOf(nodeId: string, card: HTMLElement, awayMs: number | null): FeedFacts | null {
  const feed = readFeed(card);
  if (!feed) return null;
  const { chats, links } = chatStore.getState();
  return { ...feed, entries: chats[nodeId]?.entries.length ?? 0, awayMs, link: links[nodeId]?.state ?? "connecting" };
}

/** The facts as a log line's figures. */
export function factsText(facts: FeedFacts): string {
  const away = facts.awayMs === null ? "first showing" : `away ${Math.round(facts.awayMs / 1000)} s`;
  return `entries ${facts.entries}, rows in sight ${facts.inBox} of ${facts.blocks} blocks, box ${facts.width}x${facts.height}, visible ${facts.visible}, scroll ${facts.scrollTop} of ${facts.scrollMax}, ${away}, link ${facts.link}`;
}

const short = (nodeId: string) => nodeId.slice(0, 8);
const frames = (n: number) => new Promise<void>((done) => (n <= 0 ? done() : requestAnimationFrame(() => void frames(n - 1).then(done))));

/** When each card was last put right. */
const putRight = new Map<string, number>();

/**
 * Looks at chat `nodeId`'s card once: a fault is logged and put right, laid out again (its scroll measured and set
 * within its content, at its newest words), else drawn anew. Resolves to the fault found, null for none.
 */
export async function lookAt(nodeId: string, card: HTMLElement, awayMs: number | null, now = Date.now()): Promise<Fault | null> {
  const facts = factsOf(nodeId, card, awayMs);
  const fault = facts && faultOf(facts);
  if (!facts || !fault) return null;
  const last = putRight.get(nodeId);
  if (last !== undefined && now - last < ONCE_PER_MS) return fault;
  putRight.set(nodeId, now);
  logInfo(`chat ${short(nodeId)}: empty once near (${fault}); ${factsText(facts)}`);
  const log = card.querySelector<HTMLElement>('[role="log"]');
  if (log) {
    log.scrollTop = log.scrollHeight;
    void log.offsetHeight;
  }
  await frames(2);
  const laidOut = factsOf(nodeId, card, awayMs);
  if (laidOut && !faultOf(laidOut)) {
    logInfo(`chat ${short(nodeId)}: put right by laying it out again`);
    return fault;
  }
  redrawCard(nodeId);
  await frames(3);
  const drawn = factsOf(nodeId, card, awayMs);
  const still = drawn && faultOf(drawn);
  logInfo(`chat ${short(nodeId)}: ${still ? `still empty once drawn anew (${still}); ${factsText(drawn)}` : "put right by drawing it anew"}`);
  return fault;
}

/** The chat cards on screen now. */
function onScreen(): number {
  let count = 0;
  for (const card of document.querySelectorAll<HTMLElement>("[data-chat]")) {
    const at = card.getBoundingClientRect();
    if (at.width > 0 && at.right > 0 && at.bottom > 0 && at.left < innerWidth && at.top < innerHeight && seen(card)) count++;
  }
  return count;
}

/**
 * The card menu's Draw again: chat `nodeId`'s conversation drawn anew at once, what the page said of it before written to
 * the app's log, with how many chats were on screen. Its way out of a card painted blank, and word that it was paint.
 */
export function redrawByHand(nodeId: string): void {
  const card = document.querySelector<HTMLElement>(`[data-chat][data-terminal="${CSS.escape(nodeId)}"]`);
  const facts = card && factsOf(nodeId, card, null);
  logInfo(`chat ${short(nodeId)}: drawn again by hand; ${facts ? `${faultOf(facts) ?? "nothing wrong seen"}; ${factsText(facts)}` : "no conversation shown"}; chats on screen ${onScreen()}`);
  redrawCard(nodeId);
}

/**
 * Watches chat `nodeId`'s card `card` come near: in view (an IntersectionObserver, which says nothing while it pans in
 * sight) and not far (`farStore`, which changes only when the zoom crosses its line). A second after, it is looked at
 * once (`lookAt`); leaving before cancels it. Returns what stops it.
 */
export function watchNear(nodeId: string, card: HTMLElement, look: typeof lookAt = lookAt): () => void {
  if (typeof IntersectionObserver === "undefined") return () => undefined;
  let inView = false;
  let near = false;
  let shown = false;
  let awaySince: number | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const update = () => {
    const now = inView && !farStore.getState().far;
    if (now === near) return;
    near = now;
    clearTimeout(timer);
    if (!near) {
      awaySince = Date.now();
      return;
    }
    const awayMs = shown && awaySince !== null ? Date.now() - awaySince : null;
    shown = true;
    timer = setTimeout(() => void look(nodeId, card, awayMs).catch((error: unknown) => console.warn("chat card not looked at", error)), LOOK_AFTER_MS);
  };
  const watch = new IntersectionObserver((entries) => {
    inView = entries.at(-1)?.isIntersecting ?? inView;
    update();
  });
  watch.observe(card);
  const unfar = farStore.subscribe((state, before) => {
    if (state.far !== before.far) update();
  });
  return () => {
    clearTimeout(timer);
    watch.disconnect();
    unfar();
  };
}
