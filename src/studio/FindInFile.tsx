import { useDeferredValue, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { closeSearchPanel, findNext, findPrevious, getSearchQuery, replaceAll, replaceNext, SearchQuery, selectMatches, setSearchQuery } from "@codemirror/search";
import type { EditorState } from "@codemirror/state";
import { runScopeHandlers, type EditorView, type Panel } from "@codemirror/view";
import { CaseSensitive, ChevronDown, ChevronUp, Regex, WholeWord, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Toggle } from "@/components/ui/toggle";
import { matchCount } from "@/engine/findText";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { Hint, HintedButton } from "@/shell/buttons";
import { studioMessages } from "./messages";

/** Past this many the count says "1000+": a letter in a long file is not counted to its end at each key. */
const MOST = 1000;

/** The editor's find, open: where it is drawn, and what the editor holds now. */
export interface OpenFind {
  dom: HTMLElement;
  view: EditorView;
  state: EditorState;
}

/** The place the editor keeps for its find, over the text: the app draws `FindInFile` in it (`show`), the keys are the editor's own. */
export function findPanel(view: EditorView, show: (open: OpenFind | null) => void): Panel {
  const dom = document.createElement("div");
  dom.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    // Escape, F3 and Ctrl+G, as in the text.
    if (runScopeHandlers(view, event, "search-panel")) event.preventDefault();
    else if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
      event.preventDefault();
      if (event.target.name === "replace") replaceNext(view);
      else (event.shiftKey ? findPrevious : findNext)(view);
    }
  });
  return {
    dom,
    top: true,
    mount: () => show({ dom, view, state: view.state }),
    update: (update) => show({ dom, view, state: update.state }),
    destroy: () => show(null),
  };
}

function matchesOf(query: SearchQuery, state: EditorState): { from: number; to: number }[] {
  const found: { from: number; to: number }[] = [];
  if (!query.valid) return found;
  const cursor = query.getCursor(state);
  for (let next = cursor.next(); !next.done && found.length < MOST; next = cursor.next()) found.push({ from: next.value.from, to: next.value.to });
  return found;
}

/**
 * Find and replace in a file: the find bar of a chat (`@/chat/find/FindBar`), with what a file adds to it, how to match
 * and what to put instead. The search itself, its marks and its keys are the editor's.
 */
export function FindInFile({ view, state }: OpenFind) {
  const t = useMessages(studioMessages).find;
  const field = useRef<HTMLInputElement>(null);
  const query = getSearchQuery(state);
  // Letters are drawn before the count they ask for.
  const settled = useDeferredValue(state);
  const found = useMemo(() => matchesOf(query, settled), [query, settled.doc]);
  const { from, to } = state.selection.main;
  const at = found.findIndex((match) => match.from === from && match.to === to);
  const none = found.length === 0;
  const more = found.length === MOST ? "+" : "";

  useLayoutEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);

  const set = (change: Partial<ConstructorParameters<typeof SearchQuery>[0]>) => {
    const { search, caseSensitive, literal, regexp, replace, wholeWord } = query;
    view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search, caseSensitive, literal, regexp, replace, wholeWord, ...change })) });
  };
  const how = (key: "caseSensitive" | "wholeWord" | "regexp", label: string, icon: ReactNode) => (
    <Hint label={label}>
      <Toggle variant="choice" size="sm" aria-label={label} pressed={query[key]} onPressedChange={(on) => set({ [key]: on })} className="w-7 shrink-0 px-0 [&_svg:not([class*='size-'])]:size-4">
        {icon}
      </Toggle>
    </Hint>
  );
  return (
    <div role="search" aria-label={t.label} data-file-find="" className="grid gap-1.5 px-2 py-1.5 font-sans text-(length:--text-ui)">
      <div className="flex min-w-0 items-center gap-1">
        {/* `main-field`: where the editor puts the keyboard when find is asked for again. */}
        <Input
          ref={field}
          {...{ "main-field": "true" }}
          value={query.search}
          onChange={(event) => set({ search: event.target.value })}
          aria-label={t.label}
          aria-invalid={(query.search !== "" && !query.valid) || undefined}
          placeholder={t.label}
          spellCheck={false}
          autoComplete="off"
          className="h-7 max-w-80 min-w-0 flex-1"
        />
        <span aria-hidden data-find-count="" className={cn("min-w-11 shrink-0 text-center text-xs tabular-nums", none ? "text-dp-danger" : "text-dp-text-2")}>
          {query.search === "" ? "" : at < 0 && !none ? `${found.length}${more}` : `${matchCount(at, found.length)}${more}`}
        </span>
        <span aria-live="polite" className="sr-only">
          {query.search === "" ? "" : none ? t.none : at < 0 ? t.found(`${found.length}${more}`) : t.place(at + 1, `${found.length}${more}`)}
        </span>
        <HintedButton size="icon-xs" variant="ghost" aria-label={t.previous} hint={t.previousHint} disabled={none} onClick={() => findPrevious(view)}>
          <ChevronUp />
        </HintedButton>
        <HintedButton size="icon-xs" variant="ghost" aria-label={t.next} hint={t.nextHint} disabled={none} onClick={() => findNext(view)}>
          <ChevronDown />
        </HintedButton>
        <span aria-hidden className="mx-1 h-4 w-px shrink-0 bg-dp-line" />
        {how("caseSensitive", t.matchCase, <CaseSensitive />)}
        {how("wholeWord", t.wholeWord, <WholeWord />)}
        {how("regexp", t.pattern, <Regex />)}
        <HintedButton size="icon-xs" variant="ghost" aria-label={t.close} hint={t.closeHint} onClick={() => closeSearchPanel(view)} className="ml-auto">
          <X />
        </HintedButton>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-1">
        <Input
          name="replace"
          value={query.replace}
          onChange={(event) => set({ replace: event.target.value })}
          aria-label={t.replaceWith}
          placeholder={t.replaceWith}
          spellCheck={false}
          autoComplete="off"
          className="h-7 max-w-80 min-w-0 flex-1"
        />
        <Button type="button" variant="ghost" size="xs" disabled={none} onClick={() => replaceNext(view)}>
          {t.replace}
        </Button>
        <Button type="button" variant="ghost" size="xs" disabled={none} onClick={() => replaceAll(view)}>
          {t.replaceAll}
        </Button>
        <Button type="button" variant="ghost" size="xs" disabled={none} onClick={() => selectMatches(view)}>
          {t.selectAll}
        </Button>
      </div>
    </div>
  );
}
