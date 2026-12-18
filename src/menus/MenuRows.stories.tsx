import type { Meta, StoryObj } from "@storybook/react-vite";
import { EXAMPLE_AGENTS, EXAMPLE_GROUPS, withFixtures } from "@sb/fixtures";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { CommandContext } from "@/commands/command";
import { CommandItem } from "./CommandItem";
import { commandVisible, MenuRows } from "./MenuRows";

const CTX: CommandContext = { project: true, workspaceId: "w1", terminalCount: 8, terminalId: "t-hulk" };

const meta = {
  title: "Menus/MenuRows",
  component: MenuRows,
  args: {
    entries: {
      pinned: ["terminal.rename"],
      sections: [
        { id: "work", keys: ["terminal.duplicate", "terminal.review", "terminal.note"] },
        { id: "end", keys: ["terminal.stop", "terminal.close"] },
      ],
      hidden: [],
    },
    render: () => null,
    visible: () => true,
  },
  render: (args) => (
    <div className="h-[380px]">
      <DropdownMenu open modal={false}>
        <DropdownMenuTrigger>⋯</DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-64">
          <MenuRows entries={args.entries} visible={(key) => commandVisible(key, CTX)} render={(key) => <CommandItem id={key} ctx={CTX} />} />
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  ),
  parameters: { docs: { story: { height: "400px" } }, ...withFixtures({ agents: EXAMPLE_AGENTS, groups: EXAMPLE_GROUPS }) },
} satisfies Meta<typeof MenuRows>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A pinned row, a separator, then two sections. */
export const PinnedAndSections: Story = {};
/** No pin: the sections alone. */
export const NoPins: Story = { args: { entries: { pinned: [], sections: [{ id: "work", keys: ["terminal.duplicate", "terminal.note"] }, { id: "end", keys: ["terminal.close"] }], hidden: [] } } };
