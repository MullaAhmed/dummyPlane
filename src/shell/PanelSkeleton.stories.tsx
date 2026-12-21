import type { Meta, StoryObj } from "@storybook/react-vite";
import { PanelSkeleton } from "./PanelSkeleton";

const meta = {
  title: "Shell/PanelSkeleton",
  component: PanelSkeleton,
  args: { label: "Loading…" },
  render: (args) => (
    <div className="relative h-[600px] w-full">
      <PanelSkeleton {...args} />
    </div>
  ),
  parameters: { pad: 0, docs: { story: { height: "600px" } } },
} satisfies Meta<typeof PanelSkeleton>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Where the Code and Memory workspaces will be: a list and a page of quiet bars, after a short grace. */
export const Loading: Story = {};
