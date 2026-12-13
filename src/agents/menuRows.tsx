import type { ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/*
 * The ＋ menu's one anatomy, shared by its views (the agents, Shell, Fleet type, Install another agent, its prompt,
 * Custom's form, Launch options, Ollama), so moving in and out never changes style. The menu has 4 px of padding:
 * boxes (a row's fill, a field, a button) start 4 px in, text and icons 12 px in, the same column in every view.
 */

/** An entry: full width, 32 px with one line, 40 with a line under the name. A full-width row has no press scale. */
export const ROW = "h-auto min-h-8 w-full justify-start gap-2 rounded-md border-0 px-2 py-1 text-left font-normal whitespace-normal active:scale-100";

/** The tile an entry's icon sits on: 24 px, radius 6, a 16 px icon. */
export const TILE = "grid size-6 shrink-0 place-items-center rounded-sm [&_svg]:size-4";

/** The neutral tile, for what is not an agent; an agent's tile is its brand tint (`brandTile`). These are the only two. */
export const NEUTRAL_TILE = cn(TILE, "bg-dp-field text-dp-text-2");

/** An agent's tile: its brand colour, faint. */
export const brandTile = (tint: string) => ({ backgroundColor: `color-mix(in srgb, ${tint} 18%, transparent)` });

/*
 * Type roles (docs/design-system.md): what a person reads as a sentence (a hint, a note, an error, the foot's
 * "Click the canvas…") is 13 px; a row's second line, an empty or loading line and a chip are 12 px.
 */

/** An entry's name: 13 px medium, one line. */
export const NAME = "block truncate text-(length:--text-ui) leading-4 font-medium text-dp-text";

/** A row's second line: 12 px, secondary, one line. */
export const SUB = "block truncate text-xs leading-4 text-dp-text-2";

/** A view's small heading: 12 px medium secondary (the section label), on the text column. */
export const HEADING = "dp-label px-2";

/** A note or hint under a field or a list, a sentence to read: 13 px, muted, on the text column. */
export const NOTE = "px-2 text-(length:--text-ui) leading-5 text-dp-text-3";

/** An error said under what failed: 13 px in the danger ink, on the text column. */
export const PROBLEM = "px-2 text-(length:--text-ui) leading-5 text-dp-danger";

/** An empty or loading line: 12 px, muted, on the text column. */
export const META = "px-2 text-xs leading-4 text-dp-text-3";

/** The one field look (as the Edit panel's): one surface step off the menu, a hairline edge that turns to the control edge under the pointer, 32 px, its text on the text column. */
export const FIELD = "h-8 rounded-md border-dp-line bg-dp-field px-2 hover:border-dp-line-strong";

/** A view's foot: a hairline the menu's width, then its sentence, muted, on the text column. */
export const FOOT = "-mx-1 mt-1 flex h-8 shrink-0 items-center justify-between gap-2 border-t border-dp-line px-3 text-(length:--text-ui) text-dp-text-3";

/** A text link of these views: the ink, underlined on hover, sized by its text. */
export const LINK = "h-auto gap-1 self-start justify-self-start rounded-sm p-0 text-xs font-normal text-dp-accent-ink";

/**
 * A view's way back, which names the view: left-aligned, a row's height, the arrow on the icons' column.
 * `self-start` and `justify-self-start` both: in a grid or a flex column it hugs its words instead of stretching and centring them.
 */
export function MenuBack({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <Button
      type="button"
      variant="ghost"
      onClick={onClick}
      className="h-8 shrink-0 gap-2 self-start justify-self-start rounded-md px-2 text-(length:--text-ui) font-medium text-dp-text active:scale-100"
    >
      <ArrowLeft className="size-3.5 text-dp-text-2" aria-hidden />
      {children}
    </Button>
  );
}
