import type { Meta, StoryObj } from "@storybook/react-vite";
import { RingPreview } from "./RingPreview";

const meta = {
  title: "Menus/RingPreview",
  component: RingPreview,
  args: { kind: "canvas" },
  parameters: { docs: { story: { height: "380px" } } },
} satisfies Meta<typeof RingPreview>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Settings › Menus: the canvas's ring, static. */
export const Canvas: Story = {};
/** A terminal's. */
export const Terminal: Story = { args: { kind: "terminal" } };
/** A group's. */
export const Group: Story = { args: { kind: "group" } };
/** A Fleet's. */
export const Fleet: Story = { args: { kind: "fleet" } };
/** A selection's. */
export const Selection: Story = { args: { kind: "selection" } };
