import { defineComponent } from "@openuidev/react-lang";
import { SingleStackedBar } from "@openuidev/react-ui/Charts";
import { useMemo } from "react";
import { z } from "zod/v4";
import { usePalette } from "@/app/theme";
import type { ThemeChoice } from "@/app/theme";
import { isTone, TONES } from "../../tones";
import { CHART_COLOURS, STATUS_COLOURS } from "../theme";
import { figureText } from "./Metric";

/**
 * `SingleStackedBarChart(labels, values, tones?)`: parts of a whole in one bar
 * (the kit's chart, with one argument added). The kit gives its parts the
 * chart palette in order; but when the parts are *states* (done, running,
 * waiting, failed), a colour is a status, and Failed must read as danger. A
 * part with a tone (success, warning, danger, info, neutral) takes its status
 * ink; a part with none takes the next colour of the categorical palette, which
 * holds no status hue (`../theme.ts`).
 *
 * The bar is the kit's own, given these colours (`customPalette`), without its
 * legend: that one printed shares only and folded every part past the third
 * behind "1 more", so the reader opened a menu to learn what the largest slice
 * was. Under the bar every part has a row: its swatch, its name, its amount as
 * written and its share. `kit.css` thins the bar to a figure (no inner line, a
 * gap of the surface between parts) and sets the rows in columns where they fit.
 */

/** The colour of each part: its status ink when it has a tone, else the next of the categorical palette, in order. */
export function splitColours(choice: ThemeChoice, tones: readonly unknown[], count: number): string[] {
  let next = 0;
  return Array.from({ length: count }, (_, i) => (isTone(tones[i]) ? STATUS_COLOURS[choice][tones[i] as keyof (typeof STATUS_COLOURS)[ThemeChoice]] : CHART_COLOURS[choice][next++ % CHART_COLOURS[choice].length]));
}

interface Context {
  props: { labels?: unknown; values?: unknown; tones?: unknown };
}

/** A part's share of the whole, in whole percent: "<1%" for a sliver, nothing when the whole is nothing. */
export function shareOf(value: number, total: number): string {
  if (!(total > 0) || !(value > 0)) return total > 0 ? "0%" : "";
  const percent = (value / total) * 100;
  return percent < 1 ? "<1%" : `${Math.round(percent)}%`;
}

function SplitBar({ props }: Context) {
  const choice = usePalette();
  const labels = Array.isArray(props.labels) ? props.labels : [];
  const values = Array.isArray(props.values) ? props.values : [];
  const tones = Array.isArray(props.tones) ? props.tones : [];
  const palette = useMemo(() => splitColours(choice, tones, labels.length), [choice, tones, labels.length]);
  const data = useMemo(() => labels.map((label, i) => ({ category: String(label), value: typeof values[i] === "number" ? (values[i] as number) : 0 })), [labels, values]);
  if (data.length === 0 || values.length === 0) return null;
  const total = data.reduce((sum, part) => sum + Math.max(part.value, 0), 0);
  return (
    <div className="dp-split" data-parts={data.length}>
      <SingleStackedBar data={data} categoryKey="category" dataKey="value" customPalette={palette} legend={false} />
      <ul className="dp-split-parts">
        {data.map((part, i) => (
          <li key={i} className="dp-split-part">
            <span aria-hidden className="dp-split-swatch" style={{ backgroundColor: palette[i] }} />
            <span className="dp-split-name">{part.category}</span>
            <span className="dp-split-value">{figureText(part.value)}</span>
            <span className="dp-split-share">{shareOf(part.value, total)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export const SingleStackedBarChart = defineComponent({
  name: "SingleStackedBarChart",
  description: "Single horizontal stacked bar: one label and one value per part. tones, one per part (success, warning, danger, info, neutral or null), when the parts are states.",
  props: z.object({ labels: z.array(z.string()), values: z.array(z.number()), tones: z.array(z.enum(TONES).nullable()).optional() }),
  component: (context) => <SplitBar {...(context as unknown as Context)} />,
});
