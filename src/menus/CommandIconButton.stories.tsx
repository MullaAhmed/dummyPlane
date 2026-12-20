import type { Meta, StoryObj } from "@storybook/react-vite";
import { EXAMPLE_AGENTS, EXAMPLE_GROUPS, withFixtures } from "@sb/fixtures";
import type { CommandContext } from "@/commands/command";
import { CommandIconButton } from "./CommandIconButton";

const CTX: CommandContext = { project: true, workspaceId: "w1", terminalCount: 8, terminalId: "t-hulk" };

const meta = {
  title: "Menus/CommandIconButton",
  component: CommandIconButton,
  args: { id: "terminal.duplicate", ctx: CTX },
  parameters: withFixtures({ agents: EXAMPLE_AGENTS, groups: EXAMPLE_GROUPS }),
} satisfies Meta<typeof CommandIconButton>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A command as its glyph, named by its hint. */
export const Duplicate: Story = {};
/** One that ends something, in danger ink on hover. */
export const Close: Story = { args: { id: "terminal.close" } };
/** Several in a row. */
export const Row: Story = {
  render: () => (
    <div className="flex gap-1">
      {["terminal.rename", "terminal.duplicate", "terminal.review", "terminal.note", "terminal.close"].map((id) => (
        <CommandIconButton key={id} id={id} ctx={CTX} />
      ))}
    </div>
  ),
};
