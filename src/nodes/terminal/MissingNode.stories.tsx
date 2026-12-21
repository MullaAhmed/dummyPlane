import type { Meta, StoryObj } from "@storybook/react-vite";
import { MissingNode } from "./MissingNode";

const meta = {
  title: "Nodes/Terminal/MissingNode",
  component: MissingNode,
  args: { text: "Terminal not found" },
  render: (args) => (
    <div className="h-40 w-96">
      <MissingNode {...args} />
    </div>
  ),
  parameters: { docs: { story: { height: "240px" } } },
} satisfies Meta<typeof MissingNode>;

export default meta;
type Story = StoryObj<typeof meta>;

/** An empty frame for 600 ms (a copy's record arrives late), then the words. */
export const Default: Story = {};
