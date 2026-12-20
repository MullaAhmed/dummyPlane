import type { Meta, StoryObj } from "@storybook/react-vite";
import { LONG_TEXT } from "@sb/fixtures";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { GreyedItem } from "./GreyedItem";

const meta = {
  title: "Menus/GreyedItem",
  component: GreyedItem,
  args: { children: "Open a Fleet", why: "No CLI that runs a Fleet is installed." },
  render: (args) => (
    <div className="h-[200px]">
      <DropdownMenu open modal={false}>
        <DropdownMenuTrigger>⋯</DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-56">
          <DropdownMenuItem>Rename</DropdownMenuItem>
          <GreyedItem {...args} />
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  ),
  parameters: { docs: { story: { height: "240px" } } },
} satisfies Meta<typeof GreyedItem>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Greyed by its ink, its reason in a hint. */
export const Greyed: Story = {};
/** Nothing in the way: a row as any other. */
export const Available: Story = { args: { why: null } };
/** A long reason. */
export const LongReason: Story = { args: { why: LONG_TEXT } };
