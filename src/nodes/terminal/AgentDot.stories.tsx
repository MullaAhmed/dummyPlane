import type { Meta, StoryObj } from "@storybook/react-vite";
import { EXAMPLE_AGENTS, withFixtures } from "@sb/fixtures";
import { AgentDot } from "./AgentDot";

const meta = {
  title: "Nodes/Terminal/AgentDot",
  component: AgentDot,
  args: { nodeId: "t-hulk" },
  // Alone, the dot takes its size from a flex row, as beside a team's names.
  render: (args) => (
    <span className="flex">
      <AgentDot {...args} />
    </span>
  ),
  parameters: { ...withFixtures({ agents: EXAMPLE_AGENTS }), docs: { story: { height: "90px" } } },
} satisfies Meta<typeof AgentDot>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The dot of an agent at work, read from its node. */
export const Working: Story = {};
/** Waiting for the user. */
export const Waiting: Story = { args: { nodeId: "t-thor" } };
/** The report the row says wins over the node's: a mission's member. */
export const ReportOverride: Story = { args: { nodeId: "t-storm", report: "failed" } };
/** Each example agent's dot beside its name, as a mission's team lists them. */
export const Team: Story = {
  render: () => (
    <ul className="flex flex-col gap-1 text-(length:--text-ui) text-dp-text">
      {EXAMPLE_AGENTS.map((a) => (
        <li key={a.id} className="flex items-center gap-2">
          <AgentDot nodeId={a.id} />
          {a.name}
          <span className="text-dp-text-2">{a.state}</span>
        </li>
      ))}
    </ul>
  ),
};
