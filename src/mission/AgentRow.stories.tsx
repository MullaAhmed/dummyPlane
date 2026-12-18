import type { Meta, StoryObj } from "@storybook/react-vite";
import { withFixtures, LONG_TEXT } from "@sb/fixtures";
import { BLOCKED_AGENTS, FLEET_ID, RUNNING_AGENTS, blocked, handedOn, laneless, member, past, report, running, seedFleet } from "@sb/fixtures/canvas";
import { InNode, OfFleet } from "@sb/fixtures/canvasViews";
import { AgentRows, GoneRow, PastRow } from "./AgentRow";
import type { Mission } from "./mission";

const rows = (flat = false, width = 440) =>
  function Rows() {
    return (
      <InNode width={width}>
        <OfFleet>{(mission) => <AgentRows nodeId={FLEET_ID} mission={mission} members={mission.members} now={Date.now()} flat={flat} />}</OfFleet>
      </InNode>
    );
  };

const fleet = (value: () => Mission, agents = RUNNING_AGENTS) => withFixtures({ agents, apply: () => seedFleet(value()) });

const meta = {
  title: "Fleet/AgentRow",
  component: AgentRows,
  args: { nodeId: FLEET_ID, mission: running(), members: [], now: 0 },
  render: rows(),
  parameters: fleet(running),
} satisfies Meta<typeof AgentRows>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Lanes' rows: a working agent with its steps, one waiting, one done and merged. */
export const Rows: Story = {};
/** An agent reported blocked: its question under its row. */
export const Blocked: Story = { parameters: fleet(blocked, BLOCKED_AGENTS) };
/** An agent that handed its task on. */
export const HandedOn: Story = { parameters: fleet(handedOn) };
/** One line each, on a mission with no lane: a failed one, a budget overrun. */
export const Flat: Story = { render: rows(true, 560), parameters: fleet(laneless) };
/** Past its budget, a long task, tasks finished before. */
export const OverBudget: Story = {
  parameters: fleet(() => running({ members: [member("Hulk", LONG_TEXT, { lane: "api", budgetMin: 10, done: ["Email and password endpoints"] })] })),
};
/** A task an agent went through before. */
export const Past: Story = {
  render: () => (
    <InNode>
      <ul className="flex flex-col gap-1">
        <PastRow member={member("Hulk", "Session cookie")} past={past("Email and password endpoints")} />
        <PastRow member={member("Thor", "Sign-in page")} past={past("Token endpoint", { status: "echec", merged: false, spentMin: 41 })} />
      </ul>
    </InNode>
  ),
};
/** An agent that left its lane: closed by its merge, or its task another's. */
export const Gone: Story = {
  render: () => (
    <InNode>
      <ul className="flex flex-col gap-1">
        <OfFleet>
          {(mission) => (
            <>
              <GoneRow mission={mission} member={member("Storm", "Document the sign-in", { cleanedUp: true, merged: true, report: report("Documented.") })} now={Date.now()} />
              <GoneRow mission={mission} member={member("Thor", "Sign-in page", { handedTo: "Sif", report: report("Blocked on the design.", "bloque") })} now={Date.now()} />
            </>
          )}
        </OfFleet>
      </ul>
    </InNode>
  ),
};
