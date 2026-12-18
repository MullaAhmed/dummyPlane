import type { Meta, StoryObj } from "@storybook/react-vite";
import { EXAMPLE_WORKSPACES, LONG_TEXT, exampleProjects, withFixtures, type AgentSeed, type Fixtures } from "@sb/fixtures";
import { SHELL_WORKSPACES } from "@sb/fixtures/shell";
import { fleetDecisionsStore } from "@/store/fleetDecisions";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { WaitingNotice } from "./WaitingNotice";

const asks = (name: string, message: string | undefined, minutes: number): AgentSeed => ({
  id: `t-${name.toLowerCase()}`,
  name,
  state: "waiting",
  minutes,
  message,
});

const notice = (agents: AgentSeed[], patch: Fixtures = {}) => withFixtures({ agents, projects: exampleProjects(), workspaces: EXAMPLE_WORKSPACES, ...patch });

const THOR = asks("Thor", "Run the migration on the staging database?", 9);

const meta = {
  title: "Shell/WaitingNotice",
  component: WaitingNotice,
  // The notice stands at the bottom left of the project view: it needs a box with a height.
  render: () => (
    <div className="relative h-[420px] w-full">
      <WaitingNotice />
    </div>
  ),
  parameters: { pad: 0, docs: { story: { height: "420px" } }, ...notice([THOR]) },
} satisfies Meta<typeof WaitingNotice>;

export default meta;
type Story = StoryObj<typeof meta>;

/** One agent asks: its name, then its question. */
export const One: Story = {};

/** Five wait: three rows, then a line that counts the others. */
export const Several: Story = {
  parameters: notice([
    THOR,
    asks("Wanda", "Delete the 4 unused images?", 7),
    asks("Storm", undefined, 5),
    asks("Loki", "Which branch should this land on?", 3),
    asks("Sif", "Allow the command `git push`?", 1),
  ]),
};

/** A long question is cut at two lines; a long name at one. */
export const LongText: Story = { parameters: notice([asks("Nehemia the very thorough end-to-end tester of the whole sign-in flow", LONG_TEXT, 4)]) };

/** An agent of another workspace: the row says which. */
export const OtherWorkspace: Story = {
  parameters: notice([THOR, asks("Rogue", "Keep the old endpoint?", 2)], {
    workspaces: SHELL_WORKSPACES,
    apply: () => nodesStore.setState((s) => ({ nodes: { ...s.nodes, "t-rogue": { ...s.nodes["t-rogue"], workspaceId: "w2" } } })),
  }),
};

/** A Fleet that waits on a decision: it has a plan for you, not a question. */
export const FleetPlan: Story = {
  parameters: notice([], {
    apply: () => {
      nodesStore.setState((s) => ({ nodes: { ...s.nodes, "f-1": { workspaceId: "w1", kind: "fleet", payload: { name: "Fleet" } } } }));
      terminalStatusStore.setState((s) => ({ statuses: { ...s.statuses, "f-1": { state: "running" } } }));
      fleetDecisionsStore.setState({ decisions: { "f-1": { kind: "plan", since: Date.now() - 120_000, message: "4 tasks in 2 phases: endpoints, then the page" } } });
    },
  }),
};

/** Nobody waits: nothing is drawn (the live region stays mounted). */
export const Nobody: Story = { parameters: notice([]) };
