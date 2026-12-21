import type { Meta, StoryObj } from "@storybook/react-vite";
import { withFixtures } from "@sb/fixtures";
import { seedView } from "@sb/fixtures/canvasScene";
import { DotGrid, DotGridBackground } from "./DotGrid";

const meta = {
  title: "Canvas/DotGrid",
  component: DotGridBackground,
  args: { step: 24, x: 0, y: 0 },
  render: (args) => (
    <div className="dp-ambient relative h-64 w-full">
      <DotGridBackground {...args} />
    </div>
  ),
  parameters: { ground: "none" },
} satisfies Meta<typeof DotGridBackground>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The dots under the canvas. */
export const Default: Story = {};
/** A wider step, as zoomed in. */
export const Wide: Story = { args: { step: 56 } };
/** The canvas's own, placed by the view (DotGrid). */
export const FromTheView: Story = {
  render: () => (
    <div className="dp-ambient relative h-64 w-full">
      <DotGrid />
    </div>
  ),
  parameters: withFixtures({ apply: () => seedView({ zoom: 1.5, scrollX: 12 }) }),
};
