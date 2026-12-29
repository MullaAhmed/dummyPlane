import { Check } from "lucide-react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { PALETTES, readThemeChoice, setThemeChoice, usePalette, type ThemeChoice } from "@/app/theme";
import { shellMessages } from "@/shell/messages";
import { setChatSetting, useChatSetting } from "../chatSettings";
import { settingsMessages } from "../messages";
import { GroupBlock, SETTING_HINT, SettingsGroup } from "../parts";
import { ChoiceRow, choicesOf } from "./ChoiceRow";

/**
 * A palette in a small frame: its canvas, and its ink as two lines of text would stand on it. Lines, not a dot: the
 * round dot is an agent's mark (docs/design-system.md, Marks). The colours alone: the background is every palette's.
 */
function Preview({ palette, chosen }: { palette: ThemeChoice; chosen: boolean }) {
  const { canvas, accent } = PALETTES[palette];
  return (
    <span
      aria-hidden
      className="relative flex h-14 flex-col justify-center gap-1.5 rounded-md px-3 ring-1 ring-dp-line ring-inset"
      style={{ backgroundColor: canvas }}
    >
      <span className="relative h-1.5 w-3/5 rounded-xs" style={{ backgroundColor: accent }} />
      <span className="relative h-1.5 w-2/5 rounded-xs" style={{ backgroundColor: accent }} />
      {/* The chosen one says so by a mark, not by its tint and border alone: on the frame, in the palette's own ink, so the
          name under it keeps its line whole whichever is chosen. */}
      {chosen && <Check data-chosen-mark className="absolute top-2 right-2 size-4" style={{ color: accent }} />}
    </span>
  );
}

/** Appearance: the theme, one of the two palettes, as the gear menu offers it. */
export function AppearanceSection() {
  const t = useMessages(shellMessages).settings;
  const { hints, diffColours } = useMessages(settingsMessages);
  const choice = usePalette();
  const colours = useChatSetting("diffColorScheme");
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
        className="grid w-full grid-cols-2 gap-3"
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
            <Preview palette={palette} chosen={palette === choice} />
            {/* Whole, wrapping in a narrow column: names cut to "Dark and Express…" told nothing apart. */}
            <span className="min-w-0 text-(length:--text-ui) leading-4 text-pretty whitespace-normal">{t.palettes[palette]}</span>
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      </GroupBlock>
      {/* Every diff the app draws, the Chat view's too (`../diffLook.ts`). */}
      <ChoiceRow name="diffColorScheme" label={diffColours.label} hint={diffColours.hint} value={colours} choices={choicesOf(diffColours.choices)} onChoose={(value) => setChatSetting("diffColorScheme", value)} />
    </SettingsGroup>
  );
}
