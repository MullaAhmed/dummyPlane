import type { Meta, StoryObj } from "@storybook/react-vite";
import type { ReactNode } from "react";
import { EXAMPLE_AGENTS, EXAMPLE_GROUPS, withFixtures } from "@sb/fixtures";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { CommandContext } from "@/commands/command";
import { CommandItem } from "./CommandItem";

const CTX: CommandContext = { project: true, workspaceId: "w1", terminalCount: 8, terminalId: "t-hulk" };

/** A ⋯ menu held open around the rows. */
function OpenMenu({ children }: { children: ReactNode }) {
  return (
    <div className="h-[360px]">
      <DropdownMenu open modal={false}>
        <DropdownMenuTrigger>⋯</DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-64">
          {children}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

const rows = (ids: string[], ctx = CTX) => () => (
  <OpenMenu>
    {ids.map((id) => (
      <CommandItem key={id} id={id} ctx={ctx} />
    ))}
  </OpenMenu>
);

const meta = {
  title: "Menus/CommandItem",
  component: CommandItem,
  args: { id: "terminal.rename", ctx: CTX },
  render: rows(["terminal.rename", "terminal.duplicate", "terminal.review", "terminal.relaunch", "terminal.note", "terminal.copyLink", "terminal.close"]),
  parameters: { docs: { story: { height: "360px" } }, ...withFixtures({ agents: EXAMPLE_AGENTS, groups: EXAMPLE_GROUPS }) },
} satisfies Meta<typeof CommandItem>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Rows as a terminal's ⋯ menu draws them: glyph, name, key, the danger one last. */
export const Rows: Story = {};
/** What cannot run now (nothing selected) is greyed and says why. */
export const Greyed: Story = { render: rows(["terminal.copy", "terminal.paste", "scene.arrangeSelection", "terminal.close"]) };
/** A group's rows. */
export const Group: Story = { render: rows(["group.addAgent", "group.arrange", "group.ungroup", "group.close"], { ...CTX, groupId: "g-signin" }) };
