import type { Meta, StoryObj } from "@storybook/react-vite";
import { program } from "@sb/fixtures/nodes-program";

const meta = {
  title: "Outputs/Charts",
  parameters: { docs: { story: { height: "420px" } } },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** Named amounts, grouped. */
export const Bar: Story = program(`root = Stack([InlineHeader("Tests per day"), BarChart(["Mon", "Tue", "Wed", "Thu", "Fri"], [Series("Passed", [380, 395, 401, 409, 412]), Series("Failed", [12, 8, 9, 3, 1])])])`);
/** Stacked. */
export const BarStacked: Story = program(`root = Stack([BarChart(["Mon", "Tue", "Wed", "Thu", "Fri"], [Series("Passed", [380, 395, 401, 409, 412]), Series("Failed", [12, 8, 9, 3, 1])], "stacked")])`);
/** One series: a ranked list, a figure at each end. */
export const HorizontalBar: Story = program(`root = Stack([InlineHeader("Slowest files, ms"), HorizontalBarChart(["legibility", "focus", "motion", "library"], [Series("Time, ms", [4210, 2890, 1900, 1240])])])`);
/** Two series. */
export const HorizontalBarSeries: Story = program(`root = Stack([HorizontalBarChart(["Per line", "Per order"], [Series("Lines", [38, 164]), Series("Files", [2, 5])])])`);
/** A trend. */
export const Line: Story = program(`root = Stack([InlineHeader("p95 latency, ms"), LineChart(["Mon", "Tue", "Wed", "Thu", "Fri"], [Series("sign-in", [120, 114, 110, 101, 98]), Series("sessions", [80, 82, 79, 77, 75])])])`);
/** A trend, filled. */
export const Area: Story = program(`root = Stack([InlineHeader("Bundle size, kB"), AreaChart(["Mon", "Tue", "Wed", "Thu", "Fri"], [Series("kB", [1180, 1190, 1210, 1205, 1230])])])`);
/** No data at all. */
export const BarEmpty: Story = program(`root = Stack([BarChart([], [])])`);
/** Many labels on a narrow node. */
export const BarMany: Story = program(`root = Stack([BarChart(["sign-in", "sign-out", "sessions", "cookies", "redirect", "errors", "limits", "audit", "docs", "tests"], [Series("Files", [4, 2, 6, 1, 3, 5, 2, 1, 7, 9])])])`, 340);
