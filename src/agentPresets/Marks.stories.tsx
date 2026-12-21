import type { Meta, StoryObj } from "@storybook/react-vite";
import { inCard } from "@sb/fixtures/settings";
import { MARK, Marks } from "./Marks";

const meta = {
  title: "Presets/Marks",
  component: Marks,
  args: { isDefault: true, isSubagentDefault: false },
  decorators: [inCard(360)],
} satisfies Meta<typeof Marks>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The repo's default. */
export const Default: Story = {};

/** The sub-agents' default. */
export const SubagentDefault: Story = { args: { isDefault: false, isSubagentDefault: true } };

/** Both, and the word style on its own. */
export const Both: Story = {
  args: { isDefault: true, isSubagentDefault: true },
  render: (args) => (
    <div className="flex items-center gap-2 text-(length:--text-ui) text-dp-text">
      Default
      <Marks {...args} />
      <span className={MARK}>Changed</span>
    </div>
  ),
};
