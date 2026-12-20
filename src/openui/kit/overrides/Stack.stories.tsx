import type { Meta, StoryObj } from "@storybook/react-vite";
import { program } from "@sb/fixtures/nodes-program";

const meta = {
  title: "Outputs/Stack",
  parameters: { docs: { story: { height: "260px" } } },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** The usual root: children in a column. */
export const Column: Story = program(`root = Stack([TextContent("First"), TextContent("Second"), TextContent("Third")])`);
/** A row. */
export const Row: Story = program(`root = Stack([Tag("Passed", "success"), Tag("Failed", "danger"), Tag("Slow", "warning")], "row", "s")`);
/** A wrapping row, as for figures. */
export const Wrap: Story = program(`root = Stack([Stack([MetricIndicatorInline(1, "one"), MetricIndicatorInline(2, "two"), MetricIndicatorInline(3, "three"), MetricIndicatorInline(4, "four"), MetricIndicatorInline(5, "five"), MetricIndicatorInline(6, "six")], "row", "l", null, null, true)])`, 320);
/** Wider gaps and centred. */
export const Gaps: Story = program(`root = Stack([TextContent("Centred"), TextContent("with a wide gap")], "column", "2xl", "center")`);
/** No children. */
export const Empty: Story = program(`root = Stack([])`);
