import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { withFixtures } from "@sb/fixtures";
import { FLEET_ID, longNames, planned, seedFleet, task } from "@sb/fixtures/canvas";
import { InNode, OfFleet } from "@sb/fixtures/canvasViews";
import type { Mission } from "./mission";
import { PlanView } from "./PlanView";

const fleet = (value: () => Mission) => withFixtures({ apply: () => seedFleet(value()) });

const meta = {
  title: "Fleet/PlanView",
  component: PlanView,
  args: { nodeId: FLEET_ID, mission: planned() },
  render: () => (
    <InNode>
      <OfFleet>{(mission) => <PlanView nodeId={FLEET_ID} mission={mission} />}</OfFleet>
    </InNode>
  ),
  parameters: fleet(() => planned()),
} satisfies Meta<typeof PlanView>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Three lanes, each with its tasks, levels, budgets and what they wait for. */
export const Lanes: Story = {};
/** The briefs shown, whole. */
export const Briefs: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(canvasElement.querySelector<HTMLElement>("[data-plan-briefs]") ?? within(canvasElement).getByRole("button"));
  },
};
/** The router on: each task's model beside its level. */
export const Routed: Story = { parameters: fleet(() => planned({ router: true })) };
/** No lane: the list of tasks, one for a linked agent. */
export const NoLanes: Story = {
  parameters: fleet(() => planned({ plan: [task("Fix the redirect", { agent: "Hulk", level: "faible" }), task("Update the lock file", { group: { id: "g-signin", name: "Sign-in rework" }, waitsFor: ["Fix the redirect"] })] })),
};
/** Long names. */
export const LongNames: Story = { parameters: fleet(() => planned({ plan: longNames().plan })) };
