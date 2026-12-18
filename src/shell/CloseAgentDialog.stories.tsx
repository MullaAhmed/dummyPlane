import type { Meta, StoryObj } from "@storybook/react-vite";
import { EXAMPLE_AGENTS, EXAMPLE_GROUPS, LONG_TEXT, withFixtures, type AgentSeed } from "@sb/fixtures";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { uiStore, type ClosingAgents } from "@/store/ui";
import { CloseAgentDialog } from "./CloseAgentDialog";

/** The dialog asked about `closing`, over the example agents (or `agents`); `more` adds what the seeds cannot say. */
const asking = (closing: ClosingAgents, agents: AgentSeed[] = EXAMPLE_AGENTS, more?: () => void) =>
  withFixtures({
    agents,
    groups: EXAMPLE_GROUPS,
    apply: () => {
      more?.();
      uiStore.getState().setClosing(closing);
    },
  });

const one = (id: string): ClosingAgents => ({ agents: [id], remove: [id] });

const fleet = (mission: boolean) => () => {
  nodesStore.setState((s) => ({
    nodes: {
      ...s.nodes,
      "f-1": {
        workspaceId: "w1",
        kind: "fleet",
        payload: { name: "Fleet", ...(mission ? { mission: { state: "en_cours" as const, maxAgents: 6, members: [] } } : {}) },
      },
    },
  }));
  terminalStatusStore.setState((s) => ({ statuses: { ...s.statuses, "f-1": { state: "running" } } }));
};

const meta = {
  title: "Shell/CloseAgentDialog",
  component: CloseAgentDialog,
  parameters: { docs: { story: { height: "360px" } }, ...asking(one("t-hulk")) },
} satisfies Meta<typeof CloseAgentDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A working agent. */
export const Working: Story = {};
/** An agent at rest. */
export const Ready: Story = { parameters: asking(one("t-storm")) };
/** A waiting agent: still running, no state named. */
export const Waiting: Story = { parameters: asking(one("t-thor")) };
/** A Fleet. */
export const Fleet: Story = { parameters: asking(one("f-1"), [], fleet(false)) };
/** A Fleet leading a mission: what closing it leaves behind. */
export const FleetInMission: Story = { parameters: asking(one("f-1"), [], fleet(true)) };
/** Several at once (Delete, or an undo). */
export const Several: Story = { parameters: asking({ agents: ["t-hulk", "t-thor", "t-wanda"], remove: ["t-hulk", "t-thor", "t-wanda"] }) };
/** An agent that opened sub-agents offers to close them too, ticked. */
export const WithSubAgents: Story = { parameters: asking({ ...one("t-hulk"), children: ["t-thor", "t-nehemia"] }) };
/** The agent itself has stopped: asked for its sub-agents only. */
export const StoppedWithSubAgents: Story = { parameters: asking({ ...one("t-rogue"), children: ["t-thor"] }) };
/** A long name. */
export const LongName: Story = {
  parameters: asking(one("t-long"), [{ id: "t-long", name: LONG_TEXT, state: "working" }]),
};
