import { useMemo, useRef, type ReactNode } from "react";
import { RotateCcw } from "lucide-react";
import { CustomColor } from "@/components/CustomColor";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useMessages } from "@/i18n";
import { useAppInk, useTerminalGround } from "@/app/ground";
import { previewTextColor, setTextColor, useTextColor, type TextSlot } from "@/app/textColor";
import { PALETTES, usePalette } from "@/app/theme";
import { TERMINAL_THEMES, terminalLookFor } from "@/nodes/terminal/terminalTheme";
import { Hint } from "@/shell/buttons";
import type { InkMove } from "@/theme/textInk";
import { APP_TEXT_SWATCHES, TERMINAL_TEXT_SWATCHES, type TextSwatch } from "@/theme/textSwatches";
import { settingsMessages } from "../messages";
import { setTextSize, TEXT_SIZES, useTextSize } from "../textSize";
import { ChoiceRow } from "./ChoiceRow";
import { SETTING_HINT, SettingRow, SettingsGroup } from "../parts";

/** The value of the theme's own colour in the row's choice: no colour is saved for it. */
const OWN = "own";

interface TextColorRowProps {
  slot: TextSlot;
  label: string;
  hint: string;
  /** The theme's own colour for this text. */
  own: string;
  swatches: readonly TextSwatch[];
  /** How the colour chosen was moved to be read, or null. */
  moved: InkMove | null;
  /** A line written in the colour, where the page itself shows none. */
  sample?: ReactNode;
}

/**
 * One text's colour: the theme's own, a few that suit the palette and any other, then Reset once one is chosen. A
 * colour moved to stay readable says which way, under its swatches: what is drawn is not quite what was picked.
 */
function TextColorRow({ slot, label, hint, own, swatches, moved, sample }: TextColorRowProps) {
  const t = useMessages(settingsMessages).text;
  const palette = usePalette();
  const chosen = useTextColor(slot, palette);
  const frame = useRef(0);
  const options = [{ id: OWN, color: own, name: t.own }, ...swatches.map(({ id, color }) => ({ id, color, name: t.names[id] }))];
  const value = chosen === null ? OWN : (swatches.find(({ color }) => color === chosen)?.id ?? "");

  // The picker can send more colours than the screen draws, and each one redraws every terminal: the last of a frame is enough.
  const preview = (color: string) => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => previewTextColor(slot, palette, color));
  };
  const choose = (color: string | null) => {
    cancelAnimationFrame(frame.current);
    void setTextColor(slot, palette, color);
  };

  return (
    <SettingRow
      data-setting={`text-${slot}`}
      label={label}
      hint={hint}
      labels={false}
      stacked
      control={({ describedBy }) => (
        <div className="flex flex-col gap-2">
          <div className="flex h-7 items-center gap-2">
            <ToggleGroup
              type="single"
              aria-label={label}
              aria-describedby={describedBy}
              value={value}
              spacing={2}
              // A press on the chosen one would leave none chosen: a radio stays on.
              onValueChange={(next) => next && choose(next === OWN ? null : options.find(({ id }) => id === next)!.color)}
            >
              {options.map(({ id, color, name }) => (
                // The hint hangs on a span: on the swatch itself it would overwrite its `data-state`.
                <Hint key={id} label={name}>
                  <span className="inline-flex rounded-full">
                    <ToggleGroupItem value={id} aria-label={name} variant="swatch"
                      // Chosen is a ring at 2 to 4 px, which focus draws too: the keyboard's mark is an outline further out.
                      className="border border-dp-line-strong focus-visible:outline-2 focus-visible:outline-offset-[5px] focus-visible:outline-dp-accent focus-visible:outline-solid" style={{ backgroundColor: color }} />
                  </span>
                </Hint>
              ))}
            </ToggleGroup>
            <CustomColor label={t.custom} value={chosen ?? own} chosen={value === ""} onPick={preview} />
            {chosen !== null && (
              <Button data-text-reset variant="ghost" size="sm" className="ml-auto" aria-label={t.resetOf(label)} onClick={() => choose(null)}>
                <RotateCcw aria-hidden />
                {t.reset}
              </Button>
            )}
          </div>
          {sample}
          <p role="status" data-text-moved className={moved ? SETTING_HINT : "sr-only"}>
            {moved && t.moved[moved]}
          </p>
        </div>
      )}
    />
  );
}

/**
 * Text, under the palettes: the colour the app's words are written in, and the terminals'. Kept per palette, so the
 * rows show the colours of the one on screen. The page itself previews the first; no terminal stands on it, so the
 * second shows a line of one.
 */
/** The window's zoom (`../textSize.ts`). A browser of the person's has its own, and no row. */
function TextSizeRow() {
  const { textSize } = useMessages(settingsMessages);
  const size = useTextSize();
  if (!("__TAURI_INTERNALS__" in window)) return null;
  return <ChoiceRow name="textSize" label={textSize.label} hint={textSize.hint} value={String(size)} choices={TEXT_SIZES.map((one): [string, string] => [String(one), textSize.percent(one)])} onChoose={(value) => void setTextSize(Number(value))} />;
}

export function TextSection() {
  const s = useMessages(settingsMessages);
  const palette = usePalette();
  const ink = useAppInk(palette);
  const ground = useTerminalGround();
  const look = useMemo(() => terminalLookFor(palette, ground), [palette, ground]);
  return (
    <SettingsGroup label={s.groups.text}>
      <TextSizeRow />
      <TextColorRow slot="app" label={s.text.app} hint={s.hints.textApp} own={PALETTES[palette].accent} swatches={APP_TEXT_SWATCHES[palette]} moved={ink?.moved ?? null} />
      <TextColorRow
        slot="terminal"
        label={s.text.terminal}
        hint={s.hints.textTerminal}
        own={TERMINAL_THEMES[palette].foreground}
        swatches={TERMINAL_TEXT_SWATCHES[palette]}
        moved={look.moved}
        sample={
          <p aria-hidden data-terminal-sample data-terminal-body="" className="relative truncate rounded-md border border-dp-line bg-dp-terminal px-3 py-2 font-mono text-xs" style={{ color: look.theme.foreground }}>
            {s.text.sample} <span style={{ color: look.theme.brightBlack }}>{s.text.sampleQuiet}</span>
          </p>
        }
      />
    </SettingsGroup>
  );
}
