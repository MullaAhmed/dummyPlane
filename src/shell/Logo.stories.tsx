import type { Meta, StoryObj } from "@storybook/react-vite";
import { Logo } from "./Logo";

const meta = {
  title: "Shell/Logo",
  component: Logo,
  args: { size: 18 },
  argTypes: { size: { control: { type: "range", min: 12, max: 128, step: 2 } } },
  render: (args) => (
    <span className="inline-flex text-dp-text">
      <Logo {...args} />
    </span>
  ),
} satisfies Meta<typeof Logo>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The mark as the title bar draws it, in the text's colour. */
export const Default: Story = {};

/** The pixels hold at larger sizes. */
export const Sizes: Story = {
  render: () => (
    <div className="flex items-end gap-6 text-dp-text">
      {[18, 32, 64, 128].map((size) => (
        <Logo key={size} size={size} />
      ))}
    </div>
  ),
};
