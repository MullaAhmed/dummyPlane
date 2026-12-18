import type { CSSProperties } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { Check, ImagePlus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useMessages } from "@/i18n";
import { BACKGROUND_EXTENSIONS } from "@/ipc/background";
import {
  BUILT_IN_GROUNDS,
  chooseBuiltInGround,
  chooseSavedImage,
  GROUND_BLUR_MAX,
  GROUND_DIM_MAX,
  GROUND_FROST_MAX,
  GROUND_OPACITY_MAX,
  GROUND_OPACITY_MIN,
  GROUND_TERMINAL_OPACITY_MAX,
  importGroundImage,
  PLAIN_GROUND,
  removeGroundImage,
  setGroundLevel,
  useGround,
  type GroundId,
} from "@/app/ground";
import { usePalette } from "@/app/theme";
import { dimFor, GLASS_SCHEMES, terminalOpacityFor } from "@/theme/glass";
import { settingsMessages } from "../messages";
import { ButtonRow, GroupBlock, SETTING_HINT, SettingRow, SettingsGroup } from "../parts";

/** The scrim the ground lays over its picture (index.css, `.dp-ambient::before`), read from the same tokens. */
const SCRIM = "color-mix(in srgb, var(--dp-canvas) calc(var(--dp-ground-dim) * 100%), transparent)";
/** The canvas's dots (src/canvas/overlay/DotGrid.tsx), for a plain background, in small. */
const DOTS = "radial-gradient(circle, var(--dp-dot) 1.2px, transparent 1.6px)";

/**
 * The ground as it stands behind the app, in small: the picture under its scrim and its blur (scaled to the frame, as a
 * quarter of the window's), and a pane of frosted glass over it with the three text roles, so Dim and Blur are judged
 * where they matter, under text. It reads the root's own variables, so it follows a slider as it moves.
 */
function Preview({ blur, plain }: { blur: number; plain: boolean }) {
  const t = useMessages(settingsMessages).ground;
  const ground: CSSProperties = plain
    ? { inset: 0, backgroundColor: "var(--dp-canvas)", backgroundImage: DOTS, backgroundSize: "16px 16px" }
    : {
        inset: -blur / 2,
        backgroundColor: "var(--dp-canvas)",
        backgroundImage: `linear-gradient(${SCRIM}, ${SCRIM}), var(--dp-ground-image)`,
        backgroundSize: "cover",
        backgroundPosition: "center",
        filter: `blur(${blur / 4}px)`,
      };
  return (
    <div data-ground-preview role="img" aria-label={t.preview} className="relative h-36 overflow-hidden rounded-md border border-dp-line">
      <div aria-hidden className="absolute" style={ground} />
      {/* The pane: the glass tokens, as index.css lays them on every pane. */}
      <div
        aria-hidden
        className="absolute inset-y-6 left-6 flex w-44 flex-col justify-center gap-2 rounded-lg border px-3"
        style={{
          background: "var(--dp-glass-pane)",
          borderColor: "var(--dp-glass-edge)",
          boxShadow: "var(--dp-glass-light)",
          backdropFilter: "var(--dp-glass-blur)",
        }}
      >
        <span className="h-1.5 w-4/5 rounded-xs bg-dp-text" />
        <span className="h-1.5 w-3/5 rounded-xs bg-dp-text-2" />
        <span className="h-1.5 w-2/5 rounded-xs bg-dp-text-3" />
      </div>
    </div>
  );
}

/** A choice's picture: the canvas and its dots for Plain, a built-in's gradient (shared tokens) or the user's image. */
function Thumb({ id, imageUrl, chosen }: { id: GroundId; imageUrl: string | null; chosen: boolean }) {
  const style: CSSProperties =
    id === PLAIN_GROUND
      ? { backgroundImage: DOTS, backgroundSize: "10px 10px" }
      : { backgroundImage: id === "image" ? (imageUrl ? `url("${imageUrl}")` : undefined) : `var(--dp-ground-${id})` };
  return (
    <span aria-hidden className={`relative block aspect-[16/10] w-full rounded-md bg-dp-canvas ring-1 ring-dp-line ring-inset ${id === PLAIN_GROUND ? "" : "bg-cover bg-center"}`} style={style}>
      {/* The chosen one says so by a mark, as a palette does: on the picture, in the ink on a dark disc that holds it. */}
      {chosen && (
        <span data-chosen-mark className="absolute top-1.5 right-1.5 grid size-5 place-items-center rounded-full bg-dp-canvas/70 text-dp-text">
          <Check className="size-3.5" />
        </span>
      )}
    </span>
  );
}

/**
 * Background, under the palettes, in every palette: Plain (the canvas and its dots, the default), the built-in
 * pictures and the user's own, a way to choose one or remove it, and the Dim and Blur of a picture. Dim shows for a
 * picture only, held to the palette's floor (glass.ts); Blur for the user's picture only: the built-in ones are soft
 * already, and blurring them changes nothing a person would see. Under it the Glass group: the panes' own Frost and
 * Opacity and the terminals' opacity (never under the palette's floor), for every ground, the preview above them
 * following them as they move.
 */
export function BackgroundSection() {
  const s = useMessages(settingsMessages);
  const t = s.ground;
  const palette = usePalette();
  const floors = GLASS_SCHEMES[palette];
  const { settings, imageUrl } = useGround();
  const choices: GroundId[] = [PLAIN_GROUND, ...BUILT_IN_GROUNDS, ...(settings.file ? ["image" as const] : [])];
  const plain = settings.id === PLAIN_GROUND;
  const picture = settings.id === "image";
  const dim = dimFor(palette, settings.dim);
  const terminalOpacity = terminalOpacityFor(palette, settings.terminalOpacity);

  const chooseImage = async () => {
    const path = await open({ multiple: false, directory: false, title: t.dialogTitle, filters: [{ name: t.filterName, extensions: [...BACKGROUND_EXTENSIONS] }] });
    if (typeof path === "string") await importGroundImage(path);
  };

  return (
    <>
      <SettingsGroup label={s.groups.background}>
        <GroupBlock className="flex flex-col gap-3">
          <p className={SETTING_HINT}>{s.hints.background}</p>
          <Preview blur={picture ? settings.blur : 0} plain={plain} />
          <ToggleGroup
            type="single"
            variant="choice"
            aria-label={t.choices}
            value={settings.id}
            // A press on the chosen one would leave none chosen: a radio stays on.
            onValueChange={(value) => {
              if (value === "image") void chooseSavedImage();
              else if (value === PLAIN_GROUND || (BUILT_IN_GROUNDS as readonly string[]).includes(value)) void chooseBuiltInGround(value as (typeof BUILT_IN_GROUNDS)[number] | typeof PLAIN_GROUND);
            }}
            className="grid w-full grid-cols-[repeat(auto-fill,minmax(5.5rem,1fr))] gap-2"
          >
            {choices.map((id) => (
              <ToggleGroupItem
                key={id}
                value={id}
                data-ground-choice={id}
                aria-label={t.names[id]}
                className="h-auto w-full flex-col items-stretch gap-1.5 rounded-lg p-1.5 text-left focus-visible:ring-offset-2 focus-visible:ring-offset-dp-surface"
              >
                <Thumb id={id} imageUrl={imageUrl} chosen={id === settings.id} />
                <span className="min-w-0 truncate text-(length:--text-ui) leading-4">{t.names[id]}</span>
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </GroupBlock>
        <ButtonRow>
          <Button data-ground-action="choose" variant="outline" size="sm" onClick={() => void chooseImage()}>
            <ImagePlus aria-hidden />
            {settings.file ? t.replace : t.choose}
          </Button>
          {settings.file && (
            <Button data-ground-action="remove" variant="ghost" size="sm" onClick={() => void removeGroundImage()}>
              <Trash2 aria-hidden />
              {t.remove}
            </Button>
          )}
        </ButtonRow>
        {!plain && (
          <SettingRow
            data-setting="ground-dim"
            label={t.dim}
            hint={s.hints.dim}
            labels={false}
            control={({ describedBy }) => (
              <Slider
                className="w-40"
                min={floors.dimMin}
                max={GROUND_DIM_MAX}
                step={0.05}
                value={[dim]}
                thumbLabel={t.dim}
                valueText={t.percent(dim)}
                aria-describedby={describedBy}
                onValueChange={([value]) => void setGroundLevel({ dim: value }, false)}
                onValueCommit={([value]) => void setGroundLevel({ dim: value }, true)}
              />
            )}
          />
        )}
        {picture && (
          <SettingRow
            data-setting="ground-blur"
            label={t.blur}
            hint={s.hints.blur}
            labels={false}
            control={({ describedBy }) => (
              <Slider
                className="w-40"
                min={0}
                max={GROUND_BLUR_MAX}
                step={2}
                value={[settings.blur]}
                thumbLabel={t.blur}
                valueText={t.pixels(settings.blur)}
                aria-describedby={describedBy}
                onValueChange={([blur]) => void setGroundLevel({ blur }, false)}
                onValueCommit={([blur]) => void setGroundLevel({ blur }, true)}
              />
            )}
          />
        )}
      </SettingsGroup>
      <SettingsGroup label={s.groups.glass}>
        <SettingRow
          data-setting="glass-frost"
          label={t.frost}
          hint={s.hints.frost}
          labels={false}
          control={({ describedBy }) => (
            <Slider
              className="w-40"
              min={0}
              max={GROUND_FROST_MAX}
              step={1}
              value={[settings.frost]}
              thumbLabel={t.frost}
              valueText={t.pixels(settings.frost)}
              aria-describedby={describedBy}
              onValueChange={([frost]) => void setGroundLevel({ frost }, false)}
              onValueCommit={([frost]) => void setGroundLevel({ frost }, true)}
            />
          )}
        />
        <SettingRow
          data-setting="glass-opacity"
          label={t.opacity}
          hint={s.hints.opacity}
          labels={false}
          control={({ describedBy }) => (
            <Slider
              className="w-40"
              min={GROUND_OPACITY_MIN}
              max={GROUND_OPACITY_MAX}
              step={0.05}
              value={[settings.opacity]}
              thumbLabel={t.opacity}
              valueText={t.percent(settings.opacity)}
              aria-describedby={describedBy}
              onValueChange={([opacity]) => void setGroundLevel({ opacity }, false)}
              onValueCommit={([opacity]) => void setGroundLevel({ opacity }, true)}
            />
          )}
        />
        <SettingRow
          data-setting="glass-terminal-opacity"
          label={t.terminalOpacity}
          hint={s.hints.terminalOpacity}
          labels={false}
          control={({ describedBy }) => (
            <Slider
              className="w-40"
              min={floors.terminalOpacityMin}
              max={GROUND_TERMINAL_OPACITY_MAX}
              step={0.05}
              value={[terminalOpacity]}
              thumbLabel={t.terminalOpacity}
              valueText={t.percent(terminalOpacity)}
              aria-describedby={describedBy}
              onValueChange={([value]) => void setGroundLevel({ terminalOpacity: value }, false)}
              onValueCommit={([value]) => void setGroundLevel({ terminalOpacity: value }, true)}
            />
          )}
        />
      </SettingsGroup>
    </>
  );
}
