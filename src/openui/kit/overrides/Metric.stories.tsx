import type { Meta, StoryObj } from "@storybook/react-vite";
import { program } from "@sb/fixtures/nodes-program";

const meta = {
  title: "Outputs/Metric",
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** Headline figures as tiles, in a wrapping row. */
export const Figures: Story = program(`root = Stack([figures])
figures = Stack([MetricIndicatorInline(409, "passed"), MetricIndicatorInline(3, "failed"), MetricIndicatorInline("48 s", "duration")], "row", "l", null, null, true)`);
/** With a trend up or down. */
export const Trend: Story = program(`root = Stack([Stack([MetricIndicatorInline("98 ms", "p95", {direction: "down", value: 12}), MetricIndicatorInline("1.2 MB", "bundle", {direction: "up", value: 4})], "row", "l", null, null, true)])`);
/** The previous value struck through. */
export const Strikethrough: Story = program(`root = Stack([Stack([MetricIndicatorWithStrikethrough("71%", "coverage", "84%", {direction: "down", value: 13}), MetricIndicatorWithStrikethrough(98, "p95 ms", 120)], "row", "l", null, null, true)])`);
/** Big numbers and long notes. */
export const Large: Story = program(`root = Stack([Stack([MetricIndicatorInline("1,284,913", "rows migrated from the old sessions table"), MetricIndicatorInline("12 h 40 min", "total")], "row", "l", null, null, true)])`);
