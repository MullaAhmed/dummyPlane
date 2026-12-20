import { useState } from "react";
import { Search } from "lucide-react";
import { Keycap } from "@/agents/composer/Keycap";
import { Button } from "@/components/ui/button";
import { openPalette } from "@/commands/paletteState";
import { commandContext } from "@/commands/registry";
import { useMessages } from "@/i18n";
import { useProjects } from "@/store/projects";
import { Hint } from "./buttons";
import { shellMessages } from "./messages";

/** Narrower than this (CSS px) the button is its icon alone, and its hint says the rest. */
const ICON_ONLY = 40;

/**
 * "⌕ Search in <project>   Ctrl+P" in a project's title bar, "Search for a project" at home: it opens "Go to".
 * In the bar that holds the workspace tabs it is the first to give way (TitleBar's `search` container): its shortcut
 * goes first, then its words, which stay its name for a screen reader.
 */
export function SearchField() {
  const t = useMessages(shellMessages).searchField;
  const home = useProjects((s) => s.view !== "project");
  const name = useProjects((s) => s.projects.find((p) => p.id === s.activeId)?.name ?? "");
  const [iconOnly, setIconOnly] = useState(false);
  const readWidth = (e: { currentTarget: HTMLElement }) => setIconOnly(e.currentTarget.offsetWidth < ICON_ONLY);
  const label = home ? t.project : t.inProject(name);
  return (
    // The hint is for the icon alone: the field already reads so.
    <Hint label={`${label} · ${t.shortcut}`} side="bottom" expanded={!iconOnly}>
      {/* A field in look, a button in kind: it opens the palette, whose input takes the typing. */}
      <Button
        variant="outline"
        // The keyboard stays where it is: it goes back there when the palette closes.
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => openPalette("goTo", commandContext())}
        onPointerEnter={readWidth}
        onFocus={readWidth}
        className="h-7 w-[440px] min-w-0 max-w-[min(34vw,100%)] justify-start gap-2 rounded-full border-dp-line bg-dp-field px-3 text-xs font-normal text-dp-text-3 hover:bg-dp-hover hover:text-dp-text-2 active:scale-100 @max-[104px]/search:w-7 @max-[104px]/search:justify-center @max-[104px]/search:gap-0 @max-[104px]/search:px-0"
      >
        <Search />
        <span className="truncate @max-[104px]/search:sr-only">{label}</span>
        <span className="ml-auto shrink-0 @max-[200px]/search:hidden">
          <Keycap>{t.shortcut}</Keycap>
        </span>
      </Button>
    </Hint>
  );
}
