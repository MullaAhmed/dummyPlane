import type { Meta, StoryObj } from "@storybook/react-vite";
import { program } from "@sb/fixtures/nodes-program";

const meta = {
  title: "Outputs/OtherCharts",
  parameters: { docs: { story: { height: "420px" } } },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** A radar chart. */
export const Radar: Story = program(`root = Stack([RadarChart(["speed", "tests", "docs", "size"], [Series("Now", [70, 90, 40, 65])])])`);
/** A radial chart. */
export const Radial: Story = program(`root = Stack([RadialChart(["tests", "build", "lint"], [110, 44, 9])])`);
/** Points of two numbers. */
export const Scatter: Story = program(`root = Stack([ScatterChart([ScatterSeries("files", [Point(1, 4), Point(2, 9), Point(3, 7), Point(5, 14)])], "size", "time")])`);
