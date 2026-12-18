import type { Meta, StoryObj } from "@storybook/react-vite";
import { withFixtures } from "@sb/fixtures";
import { FLEET_ID, nightSet, running, seedFleet } from "@sb/fixtures/canvas";
import { InNode, OfFleet } from "@sb/fixtures/canvasViews";
import type { Mission } from "./mission";
import { NightSummary } from "./NightSummary";

const fleet = (value: () => Mission) => withFixtures({ apply: () => seedFleet(value()) });

const meta = {
  title: "Fleet/NightSummary",
  component: NightSummary,
  args: { nodeId: FLEET_ID, mission: nightSet() },
  render: () => (
    <InNode>
      <OfFleet>{(mission) => <NightSummary nodeId={FLEET_ID} mission={mission} />}</OfFleet>
    </InNode>
  ),
  parameters: fleet(nightSet),
} satisfies Meta<typeof NightSummary>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Set, not launched: Edit and Cancel. */
export const Set: Story = {};
/** At work: the time left, nothing to change. */
export const Running: Story = { parameters: fleet(() => running({ overnight: true, budgetMin: 480, permission: "work", tickets: { kind: "linear", team: "APP", label: "night" }, autoLaunch: true })) };
/** The tickets come from the project's backlog. */
export const Backlog: Story = { parameters: fleet(() => ({ ...nightSet(), tickets: { kind: "backlog" } })) };
