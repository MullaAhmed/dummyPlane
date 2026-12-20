import { useState } from "react";
import { PenLine } from "lucide-react";
import { canvasStore } from "@/canvas/canvasStore";
import { CustomColor } from "@/components/CustomColor";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useMessages } from "@/i18n";
import { useTheme } from "@/app/theme";
import { displayColorFor, sceneColorFor } from "@/theme/sceneColors";
import { PEN_COLORS } from "@/theme/penColors";
import { PEN_WIDTHS } from "./tools";
import { Hint, ToolButton } from "./buttons";
import { shellMessages } from "./messages";

/** A width: a 32 px square on the card (the Toggle's choice look: chosen, the accent's tint and border). */
const WIDTH = "size-8 bg-dp-card p-0";

/** Pen tool with its color and width menu. */
export function PenMenu({ active }: { active: boolean }) {
  const t = useMessages(shellMessages).pen;
  const [open, setOpen] = useState(false);
  const theme = useTheme();
  const [color, setColor] = useState(PEN_COLORS[0].scene);
  const [width, setWidth] = useState(2);

  const choose = (next: { color?: string; width?: number }) => {
    const api = canvasStore.getState().api;
    if (!api) return;
    const nextColor = next.color ?? color;
    const nextWidth = next.width ?? width;
    setColor(nextColor);
    setWidth(nextWidth);
    api.updateScene({
      appState: { currentItemStrokeColor: nextColor, currentItemStrokeWidth: nextWidth },
    });
    api.setActiveTool({ type: "freedraw" });
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) return;
        // Opening picks the pen with the colour and width in force (shared with the shapes): it writes nothing.
        const api = canvasStore.getState().api;
        if (!api) return;
        const app = api.getAppState();
        setColor(app.currentItemStrokeColor);
        setWidth(app.currentItemStrokeWidth);
        api.setActiveTool({ type: "freedraw" });
      }}
    >
      <PopoverTrigger asChild>
        <ToolButton toggle label={t.button} active={active}>
          <PenLine />
        </ToolButton>
      </PopoverTrigger>
      <PopoverContent side="right" sideOffset={12} className="flex w-60 flex-col gap-3 rounded-lg">
        <section className="flex flex-col gap-2">
          <p className="dp-label">{t.color}</p>
          {/* A click picks even the colour in force: it takes the pen again. The value only shows which one it is. */}
          <ToggleGroup type="single" value={color} aria-label={t.color} spacing={2} className="flex-wrap">
            {PEN_COLORS.map(({ scene }, index) => (
              // The label is the French one stored with the color; the interface shows its own language's.
              // The hint hangs on a span: on the toggle itself it would overwrite its `data-state` (on / off), which the selection ring reads.
              <Hint key={scene} label={t.colors[index]}>
                <span className="inline-flex rounded-full">
                  <ToggleGroupItem
                    value={scene}
                    aria-label={t.colors[index]}
                    onClick={() => choose({ color: scene })}
                    variant="swatch"
                    style={{ backgroundColor: displayColorFor(scene, theme) }}
                  />
                </span>
              </Hint>
            ))}
            <CustomColor label={t.custom} onPick={(picked) => choose({ color: sceneColorFor(picked, theme) })} />
          </ToggleGroup>
        </section>
        <section className="flex flex-col gap-2">
          <p className="dp-label">{t.width}</p>
          <ToggleGroup type="single" value={String(width)} aria-label={t.width} spacing={2}>
            {PEN_WIDTHS.map((w) => (
              <ToggleGroupItem key={w} value={String(w)} aria-label={t.widthN(w)} onClick={() => choose({ width: w })} variant="choice" className={WIDTH}>
                <span className="rounded-full bg-dp-text" style={{ width: w + 2, height: w + 2 }} />
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </section>
      </PopoverContent>
    </Popover>
  );
}
