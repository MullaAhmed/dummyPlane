import type { Meta, StoryObj } from "@storybook/react-vite";
import { program } from "@sb/fixtures/nodes-program";

const meta = {
  title: "Outputs/SingleStackedBarChart",
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** Parts of a whole in one bar, each with amount and share. */
export const Parts: Story = program(`root = Stack([InlineHeader("Time by stage, s"), SingleStackedBarChart(["install", "typecheck", "tests", "build"], [20, 35, 110, 44])])`);
/** Tones for states. */
export const Tones: Story = program(`root = Stack([SingleStackedBarChart(["passed", "failed", "skipped"], [409, 3, 4], ["success", "danger", "neutral"])])`);
/** Two parts. */
export const TwoParts: Story = program(`root = Stack([SingleStackedBarChart(["migrated", "left"], [34, 86])])`);
