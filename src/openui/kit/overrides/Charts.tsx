import { defineComponent } from "@openuidev/react-lang";
import { AreaChartCondensed, BarChartCondensed, HorizontalBarChart as KitHorizontalBars, LineChartCondensed } from "@openuidev/react-ui/Charts";
import { openuiLibrary } from "@openuidev/react-ui/genui-lib";
import { useMemo } from "react";
import { figureText } from "./Metric";

/**
 * `BarChart`, `HorizontalBarChart`, `LineChart` and `AreaChart`, the kit's own
 * charts and signatures, with the settings an output wants and the kit's
 * library does not pass:
 *
 * - **220 px tall** unless the program says otherwise. The kit's default is
 *   near 300, which is over half of a node: a chart pushed everything after it
 *   below the fold, and its marks were no easier to read for it.
 * - **thin bars** (24 px at most, 4 px corners) with no line drawn inside
 *   them: the kit's inner line is ornament, and a bar as wide as its band reads
 *   as a block, not as a value.
 * - **a legend only where there is something to tell apart**: two series or
 *   more, or an axis caption (which the kit prints in the legend's strip). One
 *   series is named by the chart's title.
 *
 * And **one series of horizontal bars is a list** (`BarList`): a row per
 * label, its name, a thin bar and its figure at the end, all on one line. The
 * kit's horizontal chart sets each name over its bar inside a plot of its own
 * height with an axis under it, so three bars took 300 px and the figures had
 * to be read off the axis. Two series or more are still the kit's chart.
 *
 * The grid, the ticks and the legend are styled in `kit.css`.
 */

const kit = openuiLibrary.components;

/** The height of a chart with an x axis, in pixels, when the program gives none. */
export const CHART_HEIGHT = 220;
/** A bar is never wider than this: the rest of its band is air. */
export const BAR_WIDTH = 24;

type Row = Record<string, string | number | null>;
interface SeriesElement {
  type?: unknown;
  props?: { category?: unknown; values?: unknown };
}

const isSeries = (value: unknown): value is SeriesElement => typeof value === "object" && value !== null && (value as SeriesElement).type === "element";

/** The kit's rows: one per label, a key per series (its name), as its own library builds them from `Series(name, values)`. */
export function chartRows(labels: unknown, series: unknown): { rows: Row[]; names: string[] } {
  const all = (Array.isArray(series) ? series : []).filter(isSeries);
  const names = all.map((s) => (typeof s.props?.category === "string" ? s.props.category : "")).filter(Boolean);
  const rows = (Array.isArray(labels) ? labels : []).map((label, i) => {
    const row: Row = { category: String(label) };
    for (const s of all) {
      const name = s.props?.category;
      const values = s.props?.values;
      if (typeof name === "string" && Array.isArray(values) && i < values.length) row[name] = typeof values[i] === "number" ? (values[i] as number) : null;
    }
    return row;
  });
  return { rows, names };
}

interface ChartProps {
  labels?: unknown;
  series?: unknown;
  variant?: unknown;
  xLabel?: unknown;
  yLabel?: unknown;
  height?: unknown;
}

function useChart(props: ChartProps) {
  const { rows, names } = useMemo(() => chartRows(props.labels, props.series), [props.labels, props.series]);
  const xAxisLabel = typeof props.xLabel === "string" && props.xLabel ? props.xLabel : undefined;
  const yAxisLabel = typeof props.yLabel === "string" && props.yLabel ? props.yLabel : undefined;
  return {
    rows,
    shared: {
      data: rows,
      categoryKey: "category" as const,
      xAxisLabel,
      yAxisLabel,
      legend: names.length > 1 || xAxisLabel !== undefined || yAxisLabel !== undefined,
      isAnimationActive: false,
    },
    height: typeof props.height === "number" && props.height > 0 ? props.height : CHART_HEIGHT,
  };
}

function Bars({ props }: { props: ChartProps }) {
  const { rows, shared, height } = useChart(props);
  if (rows.length === 0) return null;
  return <BarChartCondensed {...shared} variant={props.variant === "stacked" ? "stacked" : "grouped"} height={height} internalLine={false} maxBarWidth={BAR_WIDTH} barRadius={4} />;
}

/** One series as rows: a name, a bar as long as its share of the largest, the figure as written. */
export function BarList({ rows, name }: { rows: readonly Row[]; name: string }) {
  const values = rows.map((row) => (typeof row[name] === "number" ? (row[name] as number) : null));
  const top = Math.max(0, ...values.map((value) => Math.abs(value ?? 0)));
  return (
    <div className="dp-bars" data-dp-bars role="list" aria-label={name}>
      {rows.map((row, i) => (
        <div key={i} className="dp-bars-row" role="listitem">
          <span className="dp-bars-name">{String(row.category)}</span>
          <span aria-hidden className="dp-bars-track">
            <span className="dp-bars-fill" style={{ width: `${top > 0 ? (Math.abs(values[i] ?? 0) / top) * 100 : 0}%` }} />
          </span>
          <span className="dp-bars-value">{values[i] === null ? "–" : figureText(values[i]!)}</span>
        </div>
      ))}
    </div>
  );
}

function HorizontalBars({ props }: { props: ChartProps }) {
  const { rows, shared } = useChart(props);
  const names = useMemo(() => chartRows(props.labels, props.series).names, [props.labels, props.series]);
  if (rows.length === 0) return null;
  if (names.length === 1) return <BarList rows={rows} name={names[0]} />;
  return <KitHorizontalBars {...shared} variant={props.variant === "stacked" ? "stacked" : "grouped"} internalLine={false} maxBarWidth={BAR_WIDTH} barRadius={4} />;
}

const curve = (variant: unknown) => (variant === "natural" || variant === "step" ? variant : "linear");

function Lines({ props }: { props: ChartProps }) {
  const { rows, shared, height } = useChart(props);
  if (rows.length === 0) return null;
  return <LineChartCondensed {...shared} variant={curve(props.variant)} height={height} />;
}

function Areas({ props }: { props: ChartProps }) {
  const { rows, shared, height } = useChart(props);
  if (rows.length === 0) return null;
  return <AreaChartCondensed {...shared} variant={curve(props.variant)} height={height} />;
}

// Each keeps the kit's own schema, the same object: the library knows a component by it, and stored programs are positional.
export const BarChart = defineComponent({ name: "BarChart", description: kit.BarChart.description, props: kit.BarChart.props, component: ({ props }) => <Bars props={props as ChartProps} /> });
export const HorizontalBarChart = defineComponent({
  name: "HorizontalBarChart",
  description: kit.HorizontalBarChart.description,
  props: kit.HorizontalBarChart.props,
  component: ({ props }) => <HorizontalBars props={props as ChartProps} />,
});
export const LineChart = defineComponent({ name: "LineChart", description: kit.LineChart.description, props: kit.LineChart.props, component: ({ props }) => <Lines props={props as ChartProps} /> });
export const AreaChart = defineComponent({ name: "AreaChart", description: kit.AreaChart.description, props: kit.AreaChart.props, component: ({ props }) => <Areas props={props as ChartProps} /> });
