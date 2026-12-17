import { defineComponent } from "@openuidev/react-lang";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { z } from "zod/v4";

/**
 * `MetricIndicatorInline(value, subtext?, trend?)` and
 * `MetricIndicatorWithStrikethrough(value, subtext?, previousValue?, trend?)`:
 * a headline figure, drawn as a stat tile.
 *
 * The kit sets the value and its note on one baseline, so four of them in a row
 * read as a sentence ("3.4 GB dummyPlane's own ~1 GB back from fix 1…") and
 * wrap wherever the line ends. A tile stacks them: the value large, in the
 * sans at 600 with the font's own proportional figures (tabular figures are
 * for columns: at this size they space a number out), its unit a step smaller
 * and quieter, the note under it in the secondary ink. A row of them is a strip
 * (`./Stack.tsx`, `.dp-stats`).
 *
 * A trend is a direction and an amount in the secondary ink, never green or
 * red: whether up is good news is not something the figure says.
 *
 * Agents write `412`, not `"412"`: a figure is a number or a string.
 */

const figure = z.union([z.string(), z.number()]);
const trend = z.object({ direction: z.enum(["up", "down"]), value: z.number() });

/** "3.4 GB" as its number and its unit, "~1 GB", "96%", "1.2M", "48 s"; anything else whole. */
export function splitFigure(value: string): { number: string; unit: string } {
  const match = /^([~≈<>≤≥+\-−±]?\s?\d[\d.,\s]*?)(\s?[^\d\s.,][^\d]*)?$/.exec(value.trim());
  if (!match) return { number: value.trim(), unit: "" };
  return { number: match[1].trim(), unit: (match[2] ?? "").trim() };
}

/** A number as written, with thousands separators: every decimal kept (the default rounds 0.0004 to 0). */
export const figureText = (value: number) => value.toLocaleString("en-US", { maximumFractionDigits: 20 });
const text = (value: unknown) => (typeof value === "number" ? figureText(value) : typeof value === "string" ? value : "");

interface StatProps {
  value?: unknown;
  subtext?: unknown;
  previousValue?: unknown;
  trend?: unknown;
}

export function StatView({ value, subtext, previousValue, trend: way }: StatProps) {
  const { number, unit } = splitFigure(text(value));
  const was = text(previousValue);
  const note = typeof subtext === "string" ? subtext.trim() : "";
  const moved = typeof way === "object" && way !== null ? (way as { direction?: unknown; value?: unknown }) : null;
  const Arrow = moved?.direction === "down" ? ArrowDownRight : ArrowUpRight;
  return (
    <div className="dp-stat">
      <div className="dp-stat-figure">
        <span className="dp-stat-value">
          {number}
          {unit && <span className="dp-stat-unit">{unit}</span>}
        </span>
        {was && <s className="dp-stat-was">{was}</s>}
        {moved && typeof moved.value === "number" && (
          <span className="dp-stat-trend" data-direction={moved.direction === "down" ? "down" : "up"}>
            <Arrow aria-hidden />
            <span className="sr-only">{moved.direction === "down" ? "down" : "up"}</span>
            {figureText(Math.abs(moved.value))}%
          </span>
        )}
      </div>
      {note && <div className="dp-stat-note">{note}</div>}
    </div>
  );
}

export const MetricIndicatorInline = defineComponent({
  name: "MetricIndicatorInline",
  description: 'A headline figure as a stat tile: the value (a number, or a string with its unit: "48 s"), a note of one to three words under it, and an optional trend. Two to four in a row Stack are a strip.',
  props: z.object({ value: figure, subtext: z.string().optional(), trend: trend.optional() }),
  component: ({ props }) => <StatView {...props} />,
});

export const MetricIndicatorWithStrikethrough = defineComponent({
  name: "MetricIndicatorWithStrikethrough",
  description: "A headline figure with the value it replaces struck through beside it: value, a note of one to three words, previousValue, and an optional trend.",
  props: z.object({ value: figure, subtext: z.string().optional(), previousValue: figure.optional(), trend: trend.optional() }),
  component: ({ props }) => <StatView {...props} />,
});
