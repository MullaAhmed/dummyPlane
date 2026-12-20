import type { Meta, StoryObj } from "@storybook/react-vite";
import { withFixtures } from "@sb/fixtures";
import { FLEET_ID, gated, planned, running, seedFleet } from "@sb/fixtures/canvas";
import { InNode, OfFleet } from "@sb/fixtures/canvasViews";
import type { Mission } from "./mission";
import { GatePrompt, PhaseStrip } from "./PhaseStrip";

const fleet = (value: () => Mission) => withFixtures({ apply: () => seedFleet(value()) });

const meta = {
  title: "Fleet/PhaseStrip",
  component: PhaseStrip,
  args: { mission: gated() },
  render: () => (
    <InNode>
      <OfFleet>{(mission) => <PhaseStrip mission={mission} />}</OfFleet>
    </InNode>
  ),
  parameters: fleet(gated),
} satisfies Meta<typeof PhaseStrip>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The first phase settled, the second at its gate. */
export const AtGate: Story = {};
/** Before the go-ahead: the first opens with it. */
export const Planned: Story = { parameters: fleet(() => planned({ flow: { ...gated().flow!, opened: [], planned: ["Explore", "Build", "Review"] } })) };
/** Approval by phase, the next one the Fleet's to ask. */
export const ByPhase: Story = { parameters: fleet(() => gated({ flow: { ...gated().flow!, approval: "phase", planned: ["Explore"] } })) };
/** A mission without phases draws nothing. */
export const NoPhases: Story = { parameters: fleet(() => running()) };
/** The gate's question, in the panel's foot: an answer, then Open. */
export const Gate: Story = {
  render: () => (
    <InNode>
      <OfFleet>{(mission) => <GatePrompt nodeId={FLEET_ID} mission={mission} />}</OfFleet>
    </InNode>
  ),
};
