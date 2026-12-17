import type { Meta, StoryObj } from "@storybook/react-vite";
import { Compare } from "@sb/blocks/Compare";
import { EXAMPLE_AGENTS, EXAMPLE_GROUPS, LONG_TEXT, exampleProjects, withFixtures, type AgentSeed } from "@sb/fixtures";
import { agentsPanelStore } from "./agentsPanelState";
import { AgentsPanel } from "./AgentsPanel";

/** The panel stands in the right lane of the project view: it needs the view's height around it. */
function InLane({ height = 720 }: { height?: number }) {
  return (
    <div className="relative w-full" style={{ height }}>
      <AgentsPanel />
    </div>
  );
}

const meta = {
  title: "Agents/AgentsPanel",
  component: AgentsPanel,
  render: () => <InLane />,
  parameters: {
    pad: 0,
    docs: { story: { height: "720px" } },
    // The example world's agents: eight, four CLIs, two groups, every state.
    ...withFixtures({ agents: EXAMPLE_AGENTS, groups: EXAMPLE_GROUPS, projects: exampleProjects() }),
  },
} satisfies Meta<typeof AgentsPanel>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Eight agents in two groups: working, waiting, done, stopped, ready, error, a large memory, one starting. */
export const Mixed: Story = {};

/** The Waiting filter: Thor alone. */
export const WaitingFilter: Story = {
  parameters: withFixtures({ agents: EXAMPLE_AGENTS, groups: EXAMPLE_GROUPS, apply: () => agentsPanelStore.setState({ filter: "waiting" }) }),
};

/** Outside any group: one section, "No group". */
export const NoGroups: Story = {
  parameters: withFixtures({ agents: EXAMPLE_AGENTS.map(({ group: _group, ...agent }) => agent), groups: [] }),
};

/** A filter that hides every agent: it says so. */
export const NoneInFilter: Story = {
  parameters: withFixtures({
    agents: EXAMPLE_AGENTS.filter((a) => a.state !== "waiting"),
    groups: EXAMPLE_GROUPS,
    apply: () => agentsPanelStore.setState({ filter: "waiting" }),
  }),
};

/** No agent on the canvas. */
export const Empty: Story = {
  parameters: withFixtures({ agents: [], groups: [] }),
};

const LONG: AgentSeed[] = [
  { id: "t-long", name: "Nehemia the very thorough end-to-end tester", state: "working", minutes: 95, group: "g-long", payload: { title: LONG_TEXT } },
  ...EXAMPLE_AGENTS.slice(0, 3).map((a) => ({ ...a, group: "g-long" })),
];

/** A long agent name and a long group name: what truncates. */
export const LongNames: Story = {
  parameters: withFixtures({ agents: LONG, groups: [{ id: "g-long", name: LONG_TEXT, role: "testers" }] }),
};

/** Today beside the redesign mock-up (STORYBOOK_REDESIGN_DIR, folder after/). */
export const CompareRedesign: Story = {
  render: () => (
    <div className="p-6">
      <Compare mockup="after/02-agents-panel-crop.png" height={620}>
        {/* The lane's own offsets, cancelled: the panel stands at the top left of its box, as tall as it. */}
        <div className="relative h-full w-[356px] [&>aside]:top-0! [&>aside]:right-0! [&>aside]:max-h-full!">
          <AgentsPanel />
        </div>
      </Compare>
    </div>
  ),
  parameters: { docs: { story: { height: "760px" } } },
};
