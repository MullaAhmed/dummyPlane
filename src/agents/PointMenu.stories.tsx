import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { POINT_MENU_ROW, PointMenu } from "./PointMenu";

const rows = (
  <DropdownMenuRadioGroup value="Second">
    {["First", "Second", "Third"].map((row) => (
      <DropdownMenuRadioItem key={row} value={row} className={POINT_MENU_ROW}>
        {row} row
      </DropdownMenuRadioItem>
    ))}
  </DropdownMenuRadioGroup>
);

const meta = {
  title: "Agents/PointMenu",
  component: PointMenu,
  args: { at: { x: 40, y: 40 }, label: "A list at a point", className: "w-52 p-1", onClose: fn(), children: rows },
  decorators: [
    (Story) => (
      <div className="h-[280px]">
        <Story />
      </div>
    ),
  ],
  parameters: { docs: { story: { height: "280px" } } },
} satisfies Meta<typeof PointMenu>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Open at a point of the window, the ticked row under the keyboard. */
export const Default: Story = {};

/** A line above the rows, and an item. */
export const WithNotice: Story = {
  args: {
    children: (
      <>
        <p className="px-2 py-1.5 text-(length:--text-ui) text-dp-text-2">Nothing was found on this machine.</p>
        <DropdownMenuSeparator />
        <DropdownMenuItem>Shell</DropdownMenuItem>
      </>
    ),
  },
};

/** Closed: nothing on screen (its anchor takes no room). */
export const Closed: Story = { args: { at: null } };
