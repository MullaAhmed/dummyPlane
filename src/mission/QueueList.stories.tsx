import type { Meta, StoryObj } from "@storybook/react-vite";
import { LONG_TEXT, withFixtures } from "@sb/fixtures";
import { FLEET_ID, RUNNING_AGENTS, finished, gated, handOff, queued, running, seedFleet } from "@sb/fixtures/canvas";
import { InNode, OfFleet } from "@sb/fixtures/canvasViews";
import type { Mission } from "./mission";
import { QueueBox, QueueList, QueueRow } from "./QueueList";

const fleet = (value: () => Mission) => withFixtures({ agents: RUNNING_AGENTS, apply: () => seedFleet(value()) });

const meta = {
  title: "Fleet/QueueList",
  component: QueueList,
  args: { nodeId: FLEET_ID, mission: running(), tasks: [] },
  render: () => (
    <InNode>
      <OfFleet>{(mission) => <QueueList nodeId={FLEET_ID} mission={mission} tasks={mission.queue ?? []} />}</OfFleet>
    </InNode>
  ),
  parameters: fleet(running),
} satisfies Meta<typeof QueueList>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Two waiting tasks, one waiting for another. */
export const Waiting: Story = {};
/** Tasks a phase holds, under its heading. */
export const HeldByPhase: Story = { parameters: fleet(gated) };
/** Nothing waiting draws nothing. */
export const Empty: Story = { parameters: fleet(() => running({ queue: [] })) };
/** The box with its count, when no lane holds the tasks. */
export const Box: Story = {
  render: () => (
    <InNode>
      <OfFleet>{(mission) => <QueueBox nodeId={FLEET_ID} mission={mission} tasks={mission.queue ?? []} />}</OfFleet>
    </InNode>
  ),
};
/** The same once the mission ended: "Not started". */
export const BoxNotStarted: Story = { ...Box, parameters: fleet(() => finished({ queue: [queued("Remember me for 30 days"), queued("Errors on the page")] })) };
/** A row on its own: next in line, handed over, a long title. */
export const Rows: Story = {
  render: () => (
    <InNode>
      <ul className="flex flex-col gap-2">
        <OfFleet>
          {(mission) => (
            <>
              <QueueRow nodeId={FLEET_ID} mission={mission} task={queued("Errors on the page", { lane: "ui", waitsFor: ["Sign-in page"] })} word="next" next why="after the lane's last task" />
              <QueueRow nodeId={FLEET_ID} mission={mission} task={queued("Error page", { lane: "ui", handoffs: [handOff("Thor", "ui")] })} word="queued" />
              <QueueRow nodeId={FLEET_ID} mission={mission} task={queued(LONG_TEXT, { group: { id: "g", name: "Sign-in rework" } })} />
            </>
          )}
        </OfFleet>
      </ul>
    </InNode>
  ),
};
