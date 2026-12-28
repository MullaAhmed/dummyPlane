import { useDeferredValue, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { asSearched, findInChat, matchCount, stepMatch, type FindMatch } from "@/engine/findText";
import { useMessages } from "@/i18n";
import { useNativeKeyDown } from "@/lib/useNativeKeyDown";
import { cn } from "@/lib/utils";
import { HintedButton } from "@/shell/buttons";
import { chatMessages } from "../messages";
import type { ChatActions, ChatShown } from "../shown";
import { bringInView, firstInView, isNear, mark, rangesIn, textsIn } from "./marks";
import { createReader } from "./parts";
import type { SoughtStore } from "./sought";

/** How often the marks follow the list as it scrolls and as its words come, and how soon words not drawn yet are looked for again. */
const FOLLOW_MS = 80;
const AGAIN_MS = 50;
/** A long chat is drawn from its end, the rest within a second or so (`useUndrawn`): past this, the words are given up on. */
const TRIES = 120;

const isAt = (a: FindMatch | null, b: FindMatch) => a?.id === b.id && a.occurrence === b.occurrence;

interface Props {
  shown: Pick<ChatShown, "rows" | "words" | "more" | "folder" | "link" | "refusal" | "approvals">;
  earlier: ChatActions["earlier"];
  /** What holds the conversation: the list is looked for in it, as it may be drawn anew (`./redraw.ts`). */
  within: RefObject<HTMLElement | null>;
  sought: SoughtStore;
  /** Goes up each time find is asked for: the field takes the keyboard, its words picked. */
  asked: number;
  close: () => void;
}

/**
 * Find in a chat, on its card: a strip under the header, in the card's own column, so it takes room from the
 * conversation and lies over no answer's button. It reads the chat's own words, not the page's: a folded step and a row
 * not drawn yet are counted at once, and the row that holds the match gone to opens. The older turns the engine left out
 * are read as soon as words are asked for. Enter and Shift+Enter go to the next and the previous match, Escape closes.
 */
export function FindBar({ shown, earlier, within, sought, asked, close }: Props) {
  const t = useMessages(chatMessages).find;
  const { rows, words, more = false, folder = "", link } = shown;
  const bar = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState("");
  // Letters are drawn before the search they ask for, however long the chat.
  const query = asSearched(useDeferredValue(typed));
  const wanted = query.trim() !== "";
  const [at, setAt] = useState<FindMatch | null>(null);
  const [writes, setWrites] = useState(0);

  const read = useMemo(() => createReader(folder), [folder]);
  const pinned = shown.refusal ? undefined : shown.approvals[0]?.id;
  // `writes`: what is being written changes no row, and is read again as it comes.
  const parts = useMemo(() => (wanted ? read(rows, words, pinned) : []), [read, rows, words, pinned, wanted, writes]);
  const matches = useMemo(() => findInChat(parts, query), [parts, query]);
  /** Where it stood, for a match that left with its row. */
  const stood = useRef(0);
  const found = matches.findIndex((match) => isAt(at, match));
  const index = found >= 0 ? found : Math.max(0, Math.min(stood.current, matches.length - 1));
  stood.current = index;

  useEffect(() => {
    if (!wanted || !words) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = words.subscribe(() => (timer ??= setTimeout(() => ((timer = undefined), setWrites((n) => n + 1)), 400)));
    return () => {
      stop();
      clearTimeout(timer);
    };
  }, [words, wanted]);

  const ready = link.state === "ready";
  useEffect(() => {
    if (wanted && more && ready) earlier?.();
  }, [wanted, more, ready, earlier]);

  const log = () => within.current?.querySelector<HTMLElement>('[role="log"]') ?? null;
  /** What the timers read: the search as it stands when they fire. */
  const latest = useRef({ matches, query, current: matches[index] as FindMatch | undefined });
  latest.current = { matches, query, current: matches[index] };

  /** Marks the matches near what is in view, and the one gone to: a long chat's thousands of others would be looked at for nothing. */
  const paint = (): Range | null => {
    const list = log();
    const { current } = latest.current;
    if (!list || !current) {
      mark(sought, null);
      return null;
    }
    const texts = textsIn(list);
    const all: Range[] = [];
    let now: Range | null = null;
    for (const id of new Set(latest.current.matches.map((match) => match.id))) {
      const text = texts.get(id);
      if (!text || (id !== current.id && !isNear(list, text))) continue;
      const ranges = rangesIn(text, latest.current.query);
      if (id === current.id) now = ranges[current.occurrence] ?? ranges.at(-1) ?? null;
      all.push(...ranges);
    }
    mark(sought, { all, now });
    return now;
  };

  const going = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** Goes to `match` once it is drawn: its row may be folded, or still to come in a long chat. */
  const goTo = (match: FindMatch) => {
    setAt(match);
    latest.current.current = match;
    sought.setState(({ sought: last }) => ({ sought: { id: match.id, n: (last?.n ?? 0) + 1 } }));
    clearTimeout(going.current);
    let tries = 0;
    let seen = false;
    const look = () => {
      const list = log();
      const range = paint();
      if (list && range) {
        const fold = range.startContainer.parentElement?.closest("details");
        if (fold) fold.open = true;
        bringInView(list, range);
        // Once more: what opened for it, or came above it, may have moved it since.
        if (seen) return;
        seen = true;
      } else if (++tries > TRIES) return;
      going.current = setTimeout(look, seen ? FOLLOW_MS * 2 : AGAIN_MS);
    };
    look();
  };

  // New words asked for: from the match it stands at, else from what the reader has in view, on.
  const [searched, setSearched] = useState("");
  useEffect(() => {
    const again = searched === query;
    if (matches.length === 0) {
      clearTimeout(going.current);
      if (!again) setAt(null);
      setSearched("");
      paint();
      return;
    }
    if (again) return;
    setSearched(query);
    const list = log();
    const from = at?.id ?? (list ? firstInView(list) : undefined);
    const places = new Map(parts.map((part, place) => [part.id, place]));
    const start = places.get(from ?? "") ?? 0;
    goTo(matches.find((match) => places.get(match.id)! >= start) ?? matches[0]);
  }, [query, matches]);

  // The marks follow the list: scrolled, a row opened by hand, words that come, the rest of a long chat being drawn.
  useEffect(() => {
    const root = within.current;
    if (!root) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const follow = () => (timer ??= setTimeout(() => ((timer = undefined), paint()), FOLLOW_MS));
    const watch = new MutationObserver((changes) => {
      if (changes.some(({ target }) => !bar.current?.contains(target))) follow();
    });
    watch.observe(root, { subtree: true, childList: true, characterData: true });
    // A scroll does not climb: heard on its way down.
    root.addEventListener("scroll", follow, { capture: true, passive: true });
    return () => {
      watch.disconnect();
      root.removeEventListener("scroll", follow, { capture: true });
      clearTimeout(timer);
      clearTimeout(going.current);
      mark(sought, null);
      sought.setState({ sought: null });
    };
  }, [within, sought]);

  useEffect(() => {
    const take = () => {
      if (document.activeElement === field.current) return;
      field.current?.focus({ preventScroll: true });
      field.current?.select();
    };
    if (document.activeElement === field.current) field.current?.select();
    take();
    // The menu it was asked from holds the keyboard until it is gone.
    const once = requestAnimationFrame(take);
    return () => cancelAnimationFrame(once);
  }, [asked]);

  const step = (by: 1 | -1) => {
    const next = matches[stepMatch(index, matches.length, by)];
    if (next) goTo(next);
  };
  useNativeKeyDown(bar, (event) => {
    if (event.isComposing) return;
    if (event.key === "Escape") close();
    else if (event.key === "Enter" && event.target === field.current) {
      event.preventDefault();
      step(event.shiftKey ? -1 : 1);
    }
  });

  const none = matches.length === 0;
  const older = wanted && more ? (ready ? t.reading : t.notRead) : null;
  return (
    <div ref={bar} role="search" aria-label={t.label} data-node-chrome="" data-chat-find="" className="shrink-0 border-b border-dp-line px-2 py-1.5">
      <div className="flex min-w-0 items-center gap-1">
        <Input
          ref={field}
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          aria-label={t.label}
          placeholder={t.label}
          maxLength={200}
          spellCheck={false}
          autoComplete="off"
          className="h-7 flex-1"
        />
        <span aria-hidden data-find-count="" className={cn("min-w-11 shrink-0 text-center text-xs tabular-nums", wanted && none && !(more && ready) ? "text-dp-danger" : "text-dp-text-2")}>
          {wanted ? matchCount(index, matches.length) : ""}
        </span>
        <span aria-live="polite" className="sr-only">
          {!wanted ? "" : none ? t.none : t.place(index + 1, matches.length)}
        </span>
        <HintedButton size="icon-xs" variant="ghost" aria-label={t.previous} hint={t.previousHint} disabled={none} onClick={() => step(-1)}>
          <ChevronUp />
        </HintedButton>
        <HintedButton size="icon-xs" variant="ghost" aria-label={t.next} hint={t.nextHint} disabled={none} onClick={() => step(1)}>
          <ChevronDown />
        </HintedButton>
        <HintedButton size="icon-xs" variant="ghost" aria-label={t.close} hint={t.closeHint} onClick={close}>
          <X />
        </HintedButton>
      </div>
      {older && (
        <p role="status" className="px-1 pt-1 text-xs leading-4 text-dp-text-2">
          {older}
        </p>
      )}
    </div>
  );
}
