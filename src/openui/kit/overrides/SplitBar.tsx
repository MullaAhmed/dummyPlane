import { defineComponent } from "@openuidev/react-lang";
import { openuiLibrary } from "@openuidev/react-ui/genui-lib";
import { ThemeContext } from "@openuidev/react-ui/ThemeProvider";
import { createElement, useContext, useMemo } from "react";
import { z } from "zod/v4";
import { usePalette } from "@/app/theme";
import type { ThemeChoice } from "@/app/theme";
import { isTone, TONES } from "../../tones";
import { CHART_COLOURS, STATUS_COLOURS } from "../theme";

/**
 * `SingleStackedBarChart(labels, values, tones?)`: parts of a whole in one bar
 * (the kit's chart, with one argument added). The kit gives its parts the
 * chart palette in order; but when the parts are *states* (done, running,
 * waiting, failed), a colour is a status, and Failed must read as danger. A
 * part with a tone (success, warning, danger, info, neutral) takes its status
 * ink; a part with none takes the next colour of the categorical palette, which
 * holds no status hue (`../theme.ts`).
 *
 * The kit's chart takes its palette from its theme, so the chart is drawn
 * inside a theme whose bar palette is this one's (the same context, one key
 * changed).
 */

/** The colour of each part: its status ink when it has a tone, else the next of the categorical palette, in order. */
export function splitColours(choice: ThemeChoice, tones: readonly unknown[], count: number): string[] {
  let next = 0;
  return Array.from({ length: count }, (_, i) => (isTone(tones[i]) ? STATUS_COLOURS[choice][tones[i] as keyof (typeof STATUS_COLOURS)[ThemeChoice]] : CHART_COLOURS[choice][next++ % CHART_COLOURS[choice].length]));
}

const kit = openuiLibrary.components.SingleStackedBarChart;

interface Context {
  props: { labels?: unknown; values?: unknown; tones?: unknown };
  renderNode: (value: unknown) => React.ReactNode;
}

function SplitBar(context: Context) {
  const choice = usePalette();
  const theme = useContext(ThemeContext);
  const labels = Array.isArray(context.props.labels) ? context.props.labels : [];
  const tones = Array.isArray(context.props.tones) ? context.props.tones : [];
  const palette = useMemo(() => splitColours(choice, tones, labels.length), [choice, tones, labels.length]);
  const inner = useMemo(() => ({ ...theme, theme: { ...theme.theme, barChartPalette: palette } }), [theme, palette]);
  return (
    <ThemeContext.Provider value={inner}>
      {createElement(kit.component as never, { ...context, props: { labels: context.props.labels, values: context.props.values } } as never)}
    </ThemeContext.Provider>
  );
}

export const SingleStackedBarChart = defineComponent({
  name: "SingleStackedBarChart",
  description: "Single horizontal stacked bar: one label and one value per part. tones, one per part (success, warning, danger, info, neutral or null), when the parts are states.",
  props: z.object({ labels: z.array(z.string()), values: z.array(z.number()), tones: z.array(z.enum(TONES).nullable()).optional() }),
  component: (context) => <SplitBar {...(context as unknown as Context)} />,
});
