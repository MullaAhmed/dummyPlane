import type { Meta, StoryObj } from "@storybook/react-vite";
import { EXAMPLE_AGENTS, withFixtures } from "@sb/fixtures";
import { seedFleet } from "@sb/fixtures/agentsArea";
import { AgentStatusDot, TargetIcon } from "./TargetMark";

const meta = {
  title: "Agents/TargetMark",
  component: TargetIcon,
  args: { target: { kind: "all" } },
  parameters: withFixtures({ agents: EXAMPLE_AGENTS, apply: () => seedFleet("f-release", "Release crew") }),
} satisfies Meta<typeof TargetIcon>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Everyone. */
export const Everyone: Story = {};
/** A group. */
export const Group: Story = { args: { target: { kind: "group", id: "g-signin" } } };
/** An agent: its CLI's mark. */
export const Agent: Story = { args: { target: { kind: "agent", id: "t-wanda" } } };
/** A Fleet: its node's mark, whichever CLI its session runs. */
export const Fleet: Story = { args: { target: { kind: "agent", id: "f-release" } } };
/** A node with no agent. */
export const Unknown: Story = { args: { target: { kind: "agent", id: "t-gone" } } };

/** `AgentStatusDot`: each agent's status, as every list of agents shows it. */
export const StatusDots: Story = {
  render: () => (
    <ul className="grid gap-2 text-(length:--text-ui) text-dp-text">
      {EXAMPLE_AGENTS.map((a) => (
        <li key={a.id} className="flex items-center gap-2">
          <TargetIcon target={{ kind: "agent", id: a.id }} />
          <span className="w-24">{a.name}</span>
          <AgentStatusDot id={a.id} />
          <span className="text-xs text-dp-text-2">{a.state}</span>
        </li>
      ))}
    </ul>
  ),
};
