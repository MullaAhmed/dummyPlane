import { useId, useMemo, useState, type ReactNode } from "react";
import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { useMessages } from "@/i18n";
import { settingsMessages } from "./messages";
import { ListRow } from "./parts";
import { findSettings, settingsIndex, type FoundSetting } from "./searchIndex";
import { SETTINGS_SECTIONS, settingsSection } from "./sections";
import { markInSettings, showSettingsSection, unmarkSettings } from "./settingsStore";

/**
 * The search over the list of sections, looking as the Library's: while it holds words, the rows that have them stand
 * where the sections did. Enter, or a press, goes to the row and marks it; Escape clears.
 */
export function SettingsSearch({ children }: { children: ReactNode }) {
  const t = useMessages(settingsMessages);
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const list = useId();
  const all = useMemo(() => {
    const inWindow = "__TAURI_INTERNALS__" in window;
    const sections: FoundSetting[] = SETTINGS_SECTIONS.map((section) => ({ section: section.id, at: null, name: section.label(t), hint: section.description?.(t) }));
    return [...sections, ...settingsIndex().filter((one) => inWindow || !one.inWindow)];
  }, [t]);
  const found = useMemo(() => findSettings(all, query), [all, query]);
  const searching = query.trim() !== "";

  const type = (next: string) => {
    unmarkSettings();
    setQuery(next);
    setAt(0);
  };
  const go = (one: FoundSetting) => {
    unmarkSettings();
    showSettingsSection(one.section);
    if (one.at) markInSettings(one.section, one.at, one.or, one.group);
  };

  return (
    <>
      <div className="relative shrink-0">
        <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-dp-text-3" />
        <Input
          type="search"
          data-settings-search=""
          aria-label={t.search.label}
          aria-controls={searching ? list : undefined}
          placeholder={t.search.label}
          value={query}
          spellCheck={false}
          onChange={(e) => type(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape" && query !== "") {
              e.preventDefault();
              type("");
            } else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && found.length > 0) {
              e.preventDefault();
              setAt((was) => (was + (e.key === "ArrowDown" ? 1 : found.length - 1)) % found.length);
            } else if (e.key === "Enter" && found[at]) {
              e.preventDefault();
              go(found[at]);
            }
          }}
          className="h-7 pl-8"
        />
      </div>
      <p role="status" className="sr-only">
        {searching ? t.search.results(found.length) : ""}
      </p>
      {!searching ? (
        children
      ) : found.length === 0 ? (
        <p data-settings-nothing="" className="px-2 py-1 text-(length:--text-ui) leading-5 break-words text-dp-text-2">
          {t.search.none(query.trim())}
        </p>
      ) : (
        <ul id={list} aria-label={t.search.label} data-settings-found="" className="flex flex-col gap-0.5">
          {found.map((one, index) => (
            <li key={`${one.section} ${one.at} ${one.name}`}>
              <ListRow
                chosen={index === at}
                aria-current={index === at || undefined}
                name={one.name}
                summary={settingsSection(one.section).label(t)}
                onClick={() => {
                  setAt(index);
                  go(one);
                }}
                // The highlighted one stays in view as the arrows walk.
                ref={index === at ? (element) => element?.scrollIntoView?.({ block: "nearest" }) : undefined}
              />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
