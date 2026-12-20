import type { Meta, StoryObj } from "@storybook/react-vite";
import { Separator } from "./separator";

const meta = {
  title: "Primitives/Separator",
  component: Separator,
  args: { orientation: "horizontal" },
  argTypes: { orientation: { control: "inline-radio", options: ["horizontal", "vertical"] } },
  render: (args) => (
    <div className="w-72 rounded-lg border border-dp-line bg-dp-surface p-3 text-(length:--text-ui) text-dp-text">
      <p>Terminals</p>
      <Separator {...args} className="my-2" />
      <p>Boards</p>
    </div>
  ),
} satisfies Meta<typeof Separator>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Between two blocks: one hairline. */
export const Horizontal: Story = {};

/** Between two things in a row: as tall as the row. */
export const Vertical: Story = {
  args: { orientation: "vertical" },
  render: (args) => (
    <div className="flex h-10 w-max items-center gap-3 rounded-lg border border-dp-line bg-dp-surface px-3 py-2 text-(length:--text-ui) text-dp-text">
      <span>3 terminals</span>
      <Separator {...args} />
      <span>1 waiting</span>
      <Separator {...args} />
      <span>4.7 GB</span>
    </div>
  ),
};
