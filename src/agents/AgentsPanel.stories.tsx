import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent } from "storybook/test";
import { EXAMPLE_AGENTS, EXAMPLE_GROUPS, LONG_TEXT, exampleProjects, withFixtures, type AgentSeed, type Fixtures } from "@sb/fixtures";
import { found, press, seedFleet, seedSessions } from "@sb/fixtures/agentsArea";
import { SHELL_WORKSPACES } from "@sb/fixtures/shell";
import { agentsPanelStore } from "./agentsPanelState";
import { AgentsPanel } from "./AgentsPanel";

/** The dropdown hangs in the right lane of the project view: its height is capped by the view's, around it. */
function InLane({ height = 820 }: { height?: number }) {
  return (
    <div className="relative w-full" style={{ height }}>
      <AgentsPanel />
    </div>
  );
}

const world = { agents: EXAMPLE_AGENTS, groups: EXAMPLE_GROUPS, projects: exampleProjects() };
const panel = (patch: Fixtures = {}) => withFixtures({ ...world, ...patch });

/** Not on screen since 20 December 2026: the title bar's count lists the agents instead (Shell/WorkingCount). Kept for its return. */
const meta = {
  title: "Agents/AgentsPanel",
  tags: ["off-screen"],
  component: AgentsPanel,
  render: () => <InLane />,
  parameters: {
    pad: 0,
    docs: { story: { height: "820px", autoplay: true } },
    // The example world's agents: eight, four CLIs, two groups, every state.
    ...panel(),
  },
} satisfies Meta<typeof AgentsPanel>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The open project's agents by group: a dot, the name, the CLI's mark, the state's word, the time. As tall as what it lists. */
export const Mixed: Story = {};

/** More agents than the lane holds: the dropdown stops at the lane's foot and its list scrolls. */
export const LongList: Story = {
  parameters: panel({ agents: Array.from({ length: 24 }, (_, i) => ({ ...EXAMPLE_AGENTS[i % 5]!, id: `t-${i}`, name: `Loki ${i + 1}`, group: "g-signin" })), groups: EXAMPLE_GROUPS.slice(0, 1) }),
};

const otherCanvas = () =>
  seedSessions(
    [
      { id: "s-storm", name: "Storm", state: "working", minutes: 6 },
      { id: "s-rogue", name: "Rogue", agent: "gemini", state: "stopped" },
    ],
    "w2",
  );
const twoCanvases = panel({ agents: EXAMPLE_AGENTS.slice(0, 3), groups: EXAMPLE_GROUPS.slice(0, 1), workspaces: SHELL_WORKSPACES, apply: otherCanvas });

/** The project's second canvas: a section under the groups of the canvas on screen. */
export const OtherCanvases: Story = { parameters: twoCanvases };

/** The Waiting filter: Thor alone. */
export const WaitingFilter: Story = {
  parameters: panel({ apply: () => agentsPanelStore.setState({ filter: "waiting" }) }),
};

/** Outside any group: one section, "No group". */
export const NoGroups: Story = {
  parameters: panel({ agents: EXAMPLE_AGENTS.map(({ group: _group, ...agent }) => agent), groups: [] }),
};

/** A filter that hides every agent: it says so. */
export const NoneInFilter: Story = {
  parameters: panel({
    agents: EXAMPLE_AGENTS.filter((a) => a.state !== "waiting"),
    apply: () => agentsPanelStore.setState({ filter: "waiting" }),
  }),
};

/** No agent in the project: it says so, a short dropdown. */
export const Empty: Story = {
  parameters: panel({ agents: [], groups: [] }),
};

const LONG: AgentSeed[] = [
  { id: "t-long", name: "Nehemia the very thorough end-to-end tester", state: "working", minutes: 95, group: "g-long", payload: { title: LONG_TEXT } },
  ...EXAMPLE_AGENTS.slice(0, 3).map((a) => ({ ...a, group: "g-long" })),
];

/** A long agent name, group name and canvas name: what truncates. */
export const LongNames: Story = {
  parameters: panel({
    agents: LONG,
    groups: [{ id: "g-long", name: LONG_TEXT, role: "testers" }],
    workspaces: [SHELL_WORKSPACES[0]!, { ...SHELL_WORKSPACES[1]!, name: LONG_TEXT }],
    apply: otherCanvas,
  }),
};

const withFleets = () => {
  seedFleet("f-release", "Release crew", { working: true });
  seedFleet("f-audit", "Design audit", { running: false });
};

/** Fleets have a section of their own under the groups, and count in the filters. */
export const Fleets: Story = {
  parameters: panel({ agents: EXAMPLE_AGENTS.slice(0, 3), groups: EXAMPLE_GROUPS.slice(0, 1), apply: withFleets }),
};

/** A Fleet and no agent. */
export const FleetsOnly: Story = { parameters: panel({ agents: [], groups: [], apply: withFleets }) };

/** The Done filter: who finished, rests, stopped or failed; each row's word still says which. */
export const DoneFilter: Story = {
  parameters: panel({ apply: () => agentsPanelStore.setState({ filter: "done" }) }),
};

/** A group folded: its header keeps the figures. */
export const Folded: Story = {
  play: async () => press('[data-section="g-signin"]'),
};

/** Reports: Done, Blocked and Failed. */
export const Reported: Story = {
  parameters: panel({
    agents: [
      { id: "t-wanda", name: "Wanda", state: "done", minutes: 3, group: "g-signin" },
      { id: "t-loki", name: "Loki", state: "blocked", minutes: 8, group: "g-signin" },
      { id: "t-nehemia", name: "Nehemia", state: "failed", minutes: 15, group: "g-signin" },
    ],
    groups: EXAMPLE_GROUPS.slice(0, 1),
  }),
};

const search = async (words: string) => {
  await press('[aria-label="Search"]');
  await userEvent.type(await found('[role="searchbox"]'), words);
};

/** The search open, on an agent's name. */
export const Search: Story = {
  play: async () => search("lo"),
};

/** A search on a canvas's name: its agents. */
export const SearchCanvas: Story = {
  parameters: twoCanvases,
  play: async () => search("backend"),
};

/** A search nothing matches. */
export const SearchNoMatch: Story = {
  play: async () => search("zzz"),
};

/** "⋯": fold or unfold the whole tree. */
export const MoreActions: Story = {
  play: async () => press('[aria-label="More actions"]'),
};

/** All folded from "⋯": the headers alone, the dropdown as short as they are. */
export const AllFolded: Story = {
  parameters: twoCanvases,
  play: async () => {
    await press('[aria-label="More actions"]');
    await press('[role="menuitem"]');
  },
};

/** Over a picture: the dropdown is a frosted pane. */
export const OverPicture: Story = { globals: { ground: "aurora" } };
