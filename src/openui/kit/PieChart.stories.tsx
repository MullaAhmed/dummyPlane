import type { Meta, StoryObj } from "@storybook/react-vite";
import { program } from "@sb/fixtures/nodes-program";

const meta = {
  title: "Outputs/PieChart",
  parameters: { docs: { story: { height: "420px" } } },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** Shares of a whole. */
export const Pie: Story = program(`root = Stack([PieChart(["tests", "build", "lint"], [110, 44, 9])])`);
/** A donut. */
export const Donut: Story = program(`root = Stack([PieChart(["tests", "build", "lint"], [110, 44, 9], "donut")])`);
/** A half circle. */
export const SemiCircle: Story = program(`root = Stack([PieChart(["passed", "failed"], [409, 3], "donut", "semiCircular")])`);
