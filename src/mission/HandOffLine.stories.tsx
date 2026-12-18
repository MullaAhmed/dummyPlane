import type { Meta, StoryObj } from "@storybook/react-vite";
import { handOff, running } from "@sb/fixtures/canvas";
import { InNode } from "@sb/fixtures/canvasViews";
import { HandOffLine } from "./HandOffLine";

const meta = {
  title: "Fleet/HandOffLine",
  component: HandOffLine,
  args: { mission: running(), handoffs: [handOff("Thor", "ui")], direction: "in" },
  render: (args) => (
    <InNode>
      <HandOffLine {...args} />
    </InNode>
  ),
} satisfies Meta<typeof HandOffLine>;

export default meta;
type Story = StoryObj<typeof meta>;

/** In the lane the task landed in: who handed it, from which lane, why. */
export const In: Story = {};
/** In the lane it left: where it went. */
export const Out: Story = { args: { direction: "out" } };
/** Handed on as many times as a task may be, and waiting: the next move is the Manager's. */
export const AtLimit: Story = { args: { handoffs: [handOff("Thor", "ui"), handOff("Sif", "api"), handOff("Thor", "ui")], waiting: true } };
/** A long reason, cut at the line's end. */
export const LongReason: Story = { args: { handoffs: [handOff("Thor", "ui", { why: "the page needs the design of the error states before anything else can be written about them" })] } };
/** Nobody handed it on: nothing. */
export const None: Story = { args: { handoffs: undefined } };
