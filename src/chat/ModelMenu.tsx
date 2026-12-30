import { useCallback, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactElement } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { useMessages } from "@/i18n";
import { matchingModels, SEARCH_FROM, type ClaudeChoice, type ModelList } from "@/modelProxy/modelList";
import { chatMessages } from "./messages";

interface Props {
  value: string;
  list: ModelList;
  /** When a pick counts, over the list. */
  heading?: string;
  /** A first row that picks no model, by its words: its value is "". */
  none?: string;
  onPick: (model: string) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  side?: "top" | "bottom";
  /** The button it opens from. */
  children: ReactElement;
}

/**
 * The models a person picks from: one list, wherever they pick (a chat's field, the Edit panel; the Chat view's page draws the
 * same one, `src/t3-overrides/.../ComposerModelEffort.tsx`). The current family, then the person's proxy's under their heading,
 * then the older ones behind a last row, folded at each opening unless the one in use is among them. A long list has a search.
 */
export function ModelMenu({ children, ...props }: Props) {
  return (
    <DropdownMenu open={props.open} onOpenChange={props.onOpenChange}>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent align="start" side={props.side} className="flex min-w-52 flex-col overflow-hidden" data-model-menu="">
        <Rows {...props} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Drawn anew at each opening. */
function Rows({ value, list, heading, none, onPick, onOpenChange }: Omit<Props, "children">) {
  const t = useMessages(chatMessages).field;
  const [query, setQuery] = useState("");
  const [older, setOlder] = useState(() => list.older.some(({ model }) => model === value));
  const field = useRef<HTMLInputElement | null>(null);
  const rows = useRef<HTMLDivElement>(null);
  const found = matchingModels(list, query);
  const first = [...found.own, ...found.proxy, ...found.older][0];
  // Radix's focus goes to the menu as it opens: the field takes it after.
  const attach = useCallback((input: HTMLInputElement | null) => {
    field.current = input;
    if (input) requestAnimationFrame(() => input.focus({ preventScroll: true }));
  }, []);
  // The one in use in sight, among the older ones too; then the older ones as they unfold, from their own row down.
  useLayoutEffect(() => void rows.current?.querySelector('[aria-checked="true"]')?.scrollIntoView({ block: "nearest" }), []);
  const unfold = () => {
    setOlder(!older);
    if (!older) requestAnimationFrame(() => void rows.current?.querySelector("[data-older-models]")?.scrollIntoView({ block: "start" }));
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape" || event.key === "Tab") return;
    // The rest is text, not the menu's typeahead; an IME composing a word keeps its keys.
    event.stopPropagation();
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      rows.current?.querySelector<HTMLElement>('[role^="menuitem"]')?.focus();
    }
    if (event.key === "Enter" && first) {
      event.preventDefault();
      onPick(first.model);
      onOpenChange(false);
    }
  };
  // A row takes the focus from under the pointer: the words being typed would go to the menu.
  const keepTyping = (event: PointerEvent) => {
    if (query && document.activeElement === field.current) event.preventDefault();
  };
  const row = ({ model, modelLabel }: ClaudeChoice) => (
    <DropdownMenuRadioItem key={model} value={model} onPointerMove={keepTyping} onPointerLeave={keepTyping}>
      <span className="min-w-0 truncate">{modelLabel}</span>
    </DropdownMenuRadioItem>
  );
  return (
    <>
      {heading && <DropdownMenuLabel className="shrink-0">{heading}</DropdownMenuLabel>}
      {list.own.length + list.proxy.length >= SEARCH_FROM && (
        <Input ref={attach} type="text" role="searchbox" value={query} aria-label={t.searchModels} placeholder={t.searchModels} onChange={(event) => setQuery(event.target.value)} onKeyDown={onKeyDown} className="m-1 h-7 w-[calc(100%-0.5rem)] shrink-0 rounded-md px-2 text-xs md:text-xs" />
      )}
      {/* With the older models unfolded the last row is cut through the middle: it shows that more follow. */}
      <div ref={rows} className="max-h-[25.5rem] min-h-0 overflow-y-auto">
        <DropdownMenuRadioGroup value={value} onValueChange={onPick}>
          {none !== undefined && !query && row({ model: "", modelLabel: none })}
          {found.own.map(row)}
          {found.proxy.length > 0 && (
            <>
              {found.own.length > 0 && <DropdownMenuSeparator />}
              <DropdownMenuLabel>{t.proxyModels}</DropdownMenuLabel>
              {found.proxy.map(row)}
            </>
          )}
          {found.older.length > 0 && (
            <>
              <DropdownMenuSeparator />
              {query ? (
                <DropdownMenuLabel>{t.olderModels}</DropdownMenuLabel>
              ) : (
                <DropdownMenuItem
                  data-older-models=""
                  aria-expanded={older}
                  onSelect={(event) => {
                    event.preventDefault();
                    unfold();
                  }}
                >
                  <span className="min-w-0 flex-1 truncate">{t.olderModels}</span>
                  {older ? <ChevronDown aria-hidden className="text-dp-text-3" /> : <ChevronRight aria-hidden className="text-dp-text-3" />}
                </DropdownMenuItem>
              )}
              {(older || query) && found.older.map(row)}
            </>
          )}
        </DropdownMenuRadioGroup>
        {!first && <p className="px-1.5 py-1.5 text-xs text-dp-text-2">{t.noModel}</p>}
      </div>
    </>
  );
}
