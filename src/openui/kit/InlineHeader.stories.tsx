import type { Meta, StoryObj } from "@storybook/react-vite";
import { program } from "@sb/fixtures/nodes-program";

const meta = {
  title: "Outputs/InlineHeader",
  parameters: { docs: { story: { height: "220px" } } },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** A compact label above a block. */
export const Heading: Story = program(`root = Stack([InlineHeader("Time by stage", "Seconds, last run"), SingleStackedBarChart(["tests", "build"], [110, 44])])`);
/** Without a description. */
export const HeadingOnly: Story = program(`root = Stack([InlineHeader("Time by stage")])`);
