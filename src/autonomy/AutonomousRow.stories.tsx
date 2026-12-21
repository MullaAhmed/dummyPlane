import type { Meta, StoryObj } from "@storybook/react-vite";
import { EXAMPLE_AGENTS, withFixtures } from "@sb/fixtures";
import { terminalOf, useNodes } from "@/store/nodes";
import { AutonomousRow } from "./AutonomousRow";

/** The Edit tab's row, its switch read back from the agent as the tab reads it. */
function Row({ nodeId }: { nodeId: string }) {
  const on = useNodes((s) => terminalOf(s.nodes[nodeId])?.autonomous === true);
  return (
    <div className="dp-glass-strong w-80 rounded-lg p-3">
      <AutonomousRow nodeId={nodeId} on={on} />
    </div>
  );
}

const meta = {
  title: "Autonomy/AutonomousRow",
  component: AutonomousRow,
  args: { nodeId: "t-hulk", on: false },
  render: (args) => <Row nodeId={args.nodeId} />,
  parameters: withFixtures({ agents: EXAMPLE_AGENTS }),
} satisfies Meta<typeof AutonomousRow>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Off: the agent waits for the user. The switch works. */
export const Off: Story = {};

/** On: the Decider answers its waits. */
export const On: Story = {
  parameters: withFixtures({ agents: EXAMPLE_AGENTS.map((a) => (a.id === "t-hulk" ? { ...a, payload: { ...a.payload, autonomous: true } } : a)) }),
};
