import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { LONG_TEXT } from "@sb/fixtures";
import { EXAMPLE_FLEET_TYPES } from "@sb/fixtures/agentsArea";
import { FleetTypePicker } from "./FleetTypePicker";

const meta = {
  title: "Agents/FleetTypePicker",
  component: FleetTypePicker,
  args: { types: EXAMPLE_FLEET_TYPES.types, hint: "Then click the canvas to place it", onBack: fn(), onPick: fn() },
  // The ＋ menu's popover: its width, its column, its surface.
  decorators: [
    (Story) => (
      <div className="dp-glass-strong flex w-72 flex-col rounded-md p-1">
        <Story />
      </div>
    ),
  ],
  parameters: { docs: { story: { height: "420px" } } },
} satisfies Meta<typeof FleetTypePicker>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Generic first, then the repo's types: a line each, or their counts when they have none. */
export const Default: Story = {};

/** One type. */
export const OneType: Story = { args: { types: [EXAMPLE_FLEET_TYPES.types[0]] } };

/** A name and a line far too long: the name cut, the line on two. */
export const LongText: Story = {
  args: { types: [{ ...EXAMPLE_FLEET_TYPES.types[0], name: LONG_TEXT, description: `${LONG_TEXT}. ${LONG_TEXT}` }] },
};
