import { Check } from "lucide-react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { PALETTES, readThemeChoice, setThemeChoice, usePalette, type ThemeChoice } from "@/app/theme";
import { shellMessages } from "@/shell/messages";
import { settingsMessages } from "../messages";
import { GroupBlock, SETTING_HINT, SettingsGroup } from "../parts";

/**
 * A palette in a small frame: its ground, and its ink as two lines of text would stand on it. Lines, not a dot: the
 * round dot is an agent's mark (docs/design-system.md, Marks).
 */
function Preview({ palette }: { palette: ThemeChoice }) {
  const { canvas, accent } = PALETTES[palette];
  return (
    <span aria-hidden className="flex h-14 flex-col justify-center gap-1.5 rounded-md px-3 ring-1 ring-dp-line ring-inset" style={{ backgroundColor: canvas }}>
      <span className="h-1.5 w-3/5 rounded-xs" style={{ backgroundColor: accent }} />
      <span className="h-1.5 w-2/5 rounded-xs" style={{ backgroundColor: accent }} />
    </span>
  );
}

/** Appearance: the theme, one of the three palettes, as the gear menu offers it. */
export function AppearanceSection() {
  const t = useMessages(shellMessages).settings;
  const hints = useMessages(settingsMessages).hints;
  const choice = usePalette();
  return (
    <SettingsGroup label={t.theme}>
      <GroupBlock>
      <p className={cn("pb-2", SETTING_HINT)}>{hints.theme}</p>
      <ToggleGroup
        type="single"
        variant="choice"
        aria-label={t.theme}
        value={choice}
        // A press on the chosen palette would leave none chosen: a radio stays on.
        onValueChange={(value) => value && void setThemeChoice(readThemeChoice(value))}
        className="grid w-full grid-cols-3 gap-3"
      >
        {(Object.keys(PALETTES) as ThemeChoice[]).map((palette) => (
          <ToggleGroupItem
            key={palette}
            value={palette}
            data-palette-choice={palette}
            aria-label={t.palettes[palette]}
            // The keyboard's ring stands 2 px off the card, so it never reads as the chosen one's border.
            className="h-auto w-full flex-col items-stretch gap-2 rounded-lg p-2 text-left focus-visible:ring-offset-2 focus-visible:ring-offset-dp-surface"
          >
            <Preview palette={palette} />
            <span className="flex min-w-0 items-center gap-2 text-(length:--text-ui)">
              <span className="min-w-0 flex-1 truncate">{t.palettes[palette]}</span>
              {/* The chosen one says so by a mark, not by its tint and border alone. */}
              {palette === choice && <Check aria-hidden className="size-4 shrink-0 text-dp-accent-ink" />}
            </span>
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      </GroupBlock>
    </SettingsGroup>
  );
}
