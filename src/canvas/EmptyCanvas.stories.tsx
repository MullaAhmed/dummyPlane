import type { Meta, StoryObj } from "@storybook/react-vite";
import { EmptyCanvas } from "./EmptyCanvas";

const meta = {
  title: "Canvas/EmptyCanvas",
  component: EmptyCanvas,
  args: { show: true },
  render: (args) => (
    <div className="relative h-[480px] w-full">
      <EmptyCanvas {...args} />
    </div>
  ),
  parameters: { pad: 0, docs: { story: { height: "480px" } } },
} satisfies Meta<typeof EmptyCanvas>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The first empty canvas's two lines. */
export const Shown: Story = {};
/** Once the canvas holds something: nothing. */
export const Hidden: Story = { args: { show: false } };
