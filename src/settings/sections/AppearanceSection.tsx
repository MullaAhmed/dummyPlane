import { Check } from "lucide-react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { useGround } from "@/app/ground";
import { PALETTES, readThemeChoice, setThemeChoice, usePalette, type ThemeChoice } from "@/app/theme";
import { shellMessages } from "@/shell/messages";
import { settingsMessages } from "../messages";
import { GroupBlock, SETTING_HINT, SettingsGroup } from "../parts";

/**
 * A palette in a small frame: its ground, and its ink as two lines of text would stand on it. Lines, not a dot: the
 * round dot is an agent's mark (docs/design-system.md, Marks).
 */
function Preview({ palette, chosen }: { palette: ThemeChoice; chosen: boolean }) {
  const { canvas, accent } = PALETTES[palette];
  const ground = useGround();
  // Glass: its ground as chosen (a built-in's gradient, the user's image once read), the lines on a pane of its glass.
  const glass = palette === "glass";
  const picture = ground.settings.id === "image" ? (ground.imageUrl ? `url("${ground.imageUrl}")` : "none") : `var(--dp-ground-${ground.settings.id})`;
  return (
    <span
      aria-hidden
      className="relative flex h-14 flex-col justify-center gap-1.5 rounded-md bg-cover bg-center px-3 ring-1 ring-dp-line ring-inset"
      style={{ backgroundColor: canvas, backgroundImage: glass ? picture : undefined }}
    >
      {/* The pane in Glass's own tint and edge (tokens.css), written out: the tile shows it whichever palette is on. */}
      {glass && <span className="absolute inset-y-2.5 left-2 w-3/5 rounded-sm border" style={{ background: "rgba(20,22,29,0.7)", borderColor: "rgba(244,244,241,0.15)" }} />}
      <span className="relative h-1.5 w-3/5 rounded-xs" style={{ backgroundColor: accent, width: glass ? "45%" : undefined }} />
      <span className="relative h-1.5 w-2/5 rounded-xs" style={{ backgroundColor: accent, width: glass ? "30%" : undefined }} />
      {/* The chosen one says so by a mark, not by its tint and border alone: on the frame, in the palette's own ink, so the
          name under it keeps its line whole whichever is chosen. */}
      {chosen && <Check data-chosen-mark className="absolute top-2 right-2 size-4" style={{ color: accent }} />}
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
    </SettingsGroup>
  );
}
