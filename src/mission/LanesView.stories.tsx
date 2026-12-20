import type { Meta, StoryObj } from "@storybook/react-vite";
import { withFixtures } from "@sb/fixtures";
import { DONE_AGENTS, FLEET_ID, RUNNING_AGENTS, finished, handedOn, laneless, longNames, member, queued, report, running, seedFleet, task } from "@sb/fixtures/canvas";
import { InNode, OfFleet } from "@sb/fixtures/canvasViews";
import type { Mission } from "./mission";
import { LanesView } from "./LanesView";

const fleet = (value: () => Mission) => withFixtures({ agents: RUNNING_AGENTS, apply: () => seedFleet(value()) });

const meta = {
  title: "Fleet/LanesView",
  component: LanesView,
  args: { nodeId: FLEET_ID, mission: running() },
  render: () => (
    <InNode>
      <OfFleet>{(mission) => <LanesView nodeId={FLEET_ID} mission={mission} />}</OfFleet>
    </InNode>
  ),
  parameters: fleet(running),
} satisfies Meta<typeof LanesView>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Three lanes: their agents, what waits in them and what is in. */
export const Running: Story = {};
/** Tasks handed on between lanes. */
export const HandedOn: Story = { parameters: fleet(handedOn) };
/** Finished: what was not started says so. */
export const Finished: Story = { parameters: withFixtures({ agents: DONE_AGENTS, apply: () => seedFleet(finished()) }) };
/** No lane: plain rows and the queue. */
export const NoLanes: Story = { parameters: fleet(laneless) };
/** A lane with nothing under way or to come: one line of its tasks. */
export const LaneOver: Story = {
  parameters: fleet(() =>
    running({
      plan: [task("Email and password endpoints", { lane: "api" }), task("Sign-in page", { lane: "ui" })],
      members: [member("Hulk", "Email and password endpoints", { lane: "api", merged: true, cleanedUp: true, report: report("Done.") }), member("Thor", "Sign-in page", { lane: "ui" })],
      queue: [queued("Errors on the page", { lane: "ui" })],
    }),
  ),
};
/** A long lane name and a long task. */
export const LongNames: Story = { parameters: fleet(longNames) };
