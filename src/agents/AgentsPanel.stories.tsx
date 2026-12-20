import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent } from "storybook/test";
import { EXAMPLE_AGENTS, EXAMPLE_GROUPS, LONG_TEXT, exampleProjects, withFixtures, type AgentSeed, type Fixtures } from "@sb/fixtures";
import { canvasOfProject, found, press, seedFleet, seedSessions, tabsByProject } from "@sb/fixtures/agentsArea";
import { SHELL_WORKSPACES } from "@sb/fixtures/shell";
import { agentsPanelStore } from "./agentsPanelState";
import { AgentsPanel } from "./AgentsPanel";

/** The sidebar stands in the right lane of the project view: it needs the view's height around it. */
function InLane({ height = 820 }: { height?: number }) {
  return (
    <div className="relative w-full" style={{ height }}>
      <AgentsPanel />
    </div>
  );
}

const world = { agents: EXAMPLE_AGENTS, groups: EXAMPLE_GROUPS, projects: exampleProjects() };
const sidebar = (patch: Fixtures = {}) => withFixtures({ ...world, ...patch });

const meta = {
  title: "Agents/AgentsPanel",
  component: AgentsPanel,
  render: () => <InLane />,
  parameters: {
    pad: 0,
    docs: { story: { height: "820px", autoplay: true } },
    // The example world's agents: eight, four CLIs, two groups, every state.
    ...sidebar(),
  },
} satisfies Meta<typeof AgentsPanel>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Agents running in the two projects not on screen. */
const atWork = () => {
  seedSessions(
    [
      { id: "s-loki", name: "Loki", state: "waiting", minutes: 9 },
      { id: "s-storm", name: "Storm", agent: "codex", state: "working", minutes: 4 },
    ],
    canvasOfProject("p-dummyplane"),
    "p-dummyplane",
  );
  seedSessions([{ id: "s-sif", name: "Sif", state: "done", minutes: 2 }], canvasOfProject("p-dummyindex"), "p-dummyindex");
};
const elsewhere = sidebar({ ipc: tabsByProject(), apply: atWork });

/** The open project unfolded, its canvas by group: a dot, the name, the CLI's mark, the state's word. The other projects folded, nothing running in them. */
export const Mixed: Story = {};

/** Agents running in other projects: each project folded, with its count; the filters count them too. */
export const SeveralProjects: Story = { parameters: elsewhere };

/** The other projects unfolded: each row says which canvas it stands on. */
export const OtherProjectsUnfolded: Story = {
  parameters: sidebar({ agents: EXAMPLE_AGENTS.slice(0, 3), groups: EXAMPLE_GROUPS.slice(0, 1), ipc: tabsByProject(), apply: atWork }),
  play: async () => {
    await press('[data-project-toggle="p-dummyplane"]');
    await press('[data-project-toggle="p-dummyindex"]');
  },
};

/** One project: its branch alone. */
export const OneProject: Story = { parameters: sidebar({ projects: exampleProjects().slice(0, 1) }) };

/** The open project's branch folded: its name and its count. */
export const CollapsedProject: Story = {
  parameters: elsewhere,
  play: async () => press('[data-project-toggle="p-example"]'),
};

/** The open project's second canvas: a section under the groups of the canvas on screen. */
export const OtherCanvases: Story = {
  parameters: sidebar({
    agents: EXAMPLE_AGENTS.slice(0, 3),
    groups: EXAMPLE_GROUPS.slice(0, 1),
    workspaces: SHELL_WORKSPACES,
    apply: () =>
      seedSessions(
        [
          { id: "s-storm", name: "Storm", state: "working", minutes: 6 },
          { id: "s-rogue", name: "Rogue", agent: "gemini", state: "stopped" },
        ],
        "w2",
      ),
  }),
};

/** The Waiting filter: Thor alone. */
export const WaitingFilter: Story = {
  parameters: sidebar({ apply: () => agentsPanelStore.setState({ filter: "waiting" }) }),
};

/** Outside any group: one section, "No group". */
export const NoGroups: Story = {
  parameters: sidebar({ agents: EXAMPLE_AGENTS.map(({ group: _group, ...agent }) => agent), groups: [] }),
};

/** A filter that hides every agent: the open project says so. */
export const NoneInFilter: Story = {
  parameters: sidebar({
    agents: EXAMPLE_AGENTS.filter((a) => a.state !== "waiting"),
    apply: () => agentsPanelStore.setState({ filter: "waiting" }),
  }),
};

/** No agent anywhere: the open project says so, the others count 0. */
export const Empty: Story = {
  parameters: sidebar({ agents: [], groups: [] }),
};

const LONG: AgentSeed[] = [
  { id: "t-long", name: "Nehemia the very thorough end-to-end tester", state: "working", minutes: 95, group: "g-long", payload: { title: LONG_TEXT } },
  ...EXAMPLE_AGENTS.slice(0, 3).map((a) => ({ ...a, group: "g-long" })),
];

/** A long agent name, group name and project name: what truncates. */
export const LongNames: Story = {
  parameters: sidebar({
    agents: LONG,
    groups: [{ id: "g-long", name: LONG_TEXT, role: "testers" }],
    projects: exampleProjects().map((p, i) => (i === 0 ? { ...p, name: LONG_TEXT } : p)),
  }),
};

const withFleets = () => {
  seedFleet("f-release", "Release crew", { working: true });
  seedFleet("f-audit", "Design audit", { running: false });
};

/** Fleets have a section of their own under the groups, and count in the filters. */
export const Fleets: Story = {
  parameters: sidebar({ agents: EXAMPLE_AGENTS.slice(0, 3), groups: EXAMPLE_GROUPS.slice(0, 1), apply: withFleets }),
};

/** A Fleet and no agent. */
export const FleetsOnly: Story = { parameters: sidebar({ agents: [], groups: [], apply: withFleets }) };

/** The Stopped filter, its chip there only while an agent is stopped. */
export const StoppedFilter: Story = {
  parameters: sidebar({ apply: () => agentsPanelStore.setState({ filter: "stopped" }) }),
};

/** A group folded: its header keeps the figures. */
export const Folded: Story = {
  play: async () => press('[data-section="g-signin"]'),
};

/** Reports: Done, Blocked and Failed. */
export const Reported: Story = {
  parameters: sidebar({
    agents: [
      { id: "t-wanda", name: "Wanda", state: "done", minutes: 3, group: "g-signin" },
      { id: "t-loki", name: "Loki", state: "blocked", minutes: 8, group: "g-signin" },
      { id: "t-nehemia", name: "Nehemia", state: "failed", minutes: 15, group: "g-signin" },
    ],
    groups: EXAMPLE_GROUPS.slice(0, 1),
  }),
};

/** The switch on Workspaces: the open project's tabs, each canvas with its agents; the one on screen filled. */
export const Workspaces: Story = {
  parameters: sidebar({ workspaces: SHELL_WORKSPACES, apply: () => agentsPanelStore.setState({ view: "workspaces" }) }),
};

const search = async (words: string) => {
  await press('[aria-label="Search"]');
  await userEvent.type(await found('[role="searchbox"]'), words);
};

/** The search open: it unfolds every project that has a match. */
export const Search: Story = {
  parameters: elsewhere,
  play: async () => search("lo"),
};

/** A search nothing matches. */
export const SearchNoMatch: Story = {
  play: async () => search("zzz"),
};

/** "⋯": fold or unfold the whole tree. */
export const MoreActions: Story = {
  play: async () => press('[aria-label="More actions"]'),
};

/** Over a picture: the sidebar is a frosted pane. */
export const OverPicture: Story = { parameters: elsewhere, globals: { ground: "aurora" } };
