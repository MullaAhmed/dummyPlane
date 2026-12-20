import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { withFixtures } from "@sb/fixtures";
import { FLEET_ID, noGoal, seedFleet } from "@sb/fixtures/canvas";
import { InNode } from "@sb/fixtures/canvasViews";
import { GoalField } from "./GoalField";

const meta = {
  title: "Fleet/GoalField",
  component: GoalField,
  args: { nodeId: FLEET_ID, keepFocus: (act) => void act() },
  render: (args) => (
    <InNode>
      <GoalField {...args} />
    </InNode>
  ),
  parameters: withFixtures({ apply: () => seedFleet(noGoal()) }),
} satisfies Meta<typeof GoalField>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Empty: Start is greyed. */
export const Empty: Story = {};
/** A goal typed: Start is live. */
export const Typed: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.type(within(canvasElement).getByRole("textbox"), "Rework the sign-in: email and password, a session cookie, and its errors.");
  },
};
