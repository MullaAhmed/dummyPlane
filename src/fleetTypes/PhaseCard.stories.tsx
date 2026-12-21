import type { Meta, StoryObj } from "@storybook/react-vite";
import { exampleFleetTypes, inCard } from "@sb/fixtures/settings";
import { PhaseCard } from "./PhaseCard";

const TYPE = exampleFleetTypes()[0];

const meta = {
  title: "Fleets/PhaseCard",
  component: PhaseCard,
  args: { type: TYPE, phase: TYPE.phases[0], index: 0, save: async () => null },
  decorators: [inCard(720)],
  parameters: { docs: { story: { height: "520px" } } },
} satisfies Meta<typeof PhaseCard>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A phase with its roles ticked and its gate. */
export const WithRoles: Story = {};

/** A phase with no gate, the roles ticked in the grid instead. */
export const RolesInGrid: Story = { args: { phase: TYPE.phases[1], index: 1, hideRoles: true } };
