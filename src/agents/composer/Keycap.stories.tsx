import type { Meta, StoryObj } from "@storybook/react-vite";
import { Keycap } from "./Keycap";

const meta = {
  title: "Agents/Keycap",
  component: Keycap,
  args: { children: "@" },
} satisfies Meta<typeof Keycap>;

export default meta;
type Story = StoryObj<typeof meta>;

/** One key. */
export const Default: Story = {};

/** A word on the cap. */
export const Word: Story = { args: { children: "Enter" } };

/** In a line, as the field's shortcuts are shown. */
export const InALine: Story = {
  render: () => (
    <p className="flex items-center gap-2 text-xs text-dp-text-2">
      <Keycap>@</Keycap> to target <Keycap>/</Keycap> for commands <Keycap>↑</Keycap> <Keycap>↓</Keycap> to recall <Keycap>Enter</Keycap> to send
    </p>
  ),
};
