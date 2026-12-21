import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { LONG_TEXT } from "@sb/fixtures";
import { type } from "@sb/fixtures/agentsArea";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { SpecialityMenu } from "./SpecialityMenu";

const SUB = '[role="menuitem"][aria-haspopup="menu"]';

const meta = {
  title: "Agents/SpecialityMenu",
  component: SpecialityMenu,
  args: { groupId: "g-signin", onDone: fn() },
  // A submenu: it only stands inside the group menu.
  render: (args) => (
    <div className="h-[520px]">
      <DropdownMenu open modal={false}>
        <DropdownMenuTrigger asChild>
          <span className="block size-px" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-48">
          <SpecialityMenu {...args} />
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  ),
  parameters: { docs: { story: { height: "520px", autoplay: true } } },
} satisfies Meta<typeof SpecialityMenu>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The row of a group with none. */
export const Row: Story = {};

/** The row of a group with one. */
export const RowSet: Story = { args: { speciality: "Sign-in" } };

/** A long one: cut on the row. */
export const RowLong: Story = { args: { speciality: LONG_TEXT } };

/** The submenu: the free field, then the roles as suggestions. */
export const Open: Story = { play: async () => type(SUB, "{ArrowRight}") };

/** With one set: the field holds it, and "None" is offered. */
export const OpenSet: Story = { args: { speciality: "Sign-in" }, play: async () => type(SUB, "{ArrowRight}") };
