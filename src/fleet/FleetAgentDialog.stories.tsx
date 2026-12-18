import type { Meta, StoryObj } from "@storybook/react-vite";
import { withFixtures } from "@sb/fixtures";
import { agentsStore } from "@/agents/agentsStore";
import { AGENT_IDS, type AgentId } from "@/ipc/pty";
import { fleetAgentStore } from "./fleetAgent";
import { FleetAgentDialog } from "./FleetAgentDialog";

const asked = (installed: AgentId[], agent: AgentId | null = null) =>
  withFixtures({
    apply: () => {
      agentsStore.setState({ agents: AGENT_IDS.map((id) => ({ id, available: installed.includes(id) })), loaded: true });
      fleetAgentStore.setState({ asking: () => {}, agent, instant: true });
    },
  });

const meta = {
  title: "Fleet/FleetAgentDialog",
  component: FleetAgentDialog,
  parameters: { docs: { story: { height: "640px" } }, ...asked(["claude", "codex", "gemini"]) },
} satisfies Meta<typeof FleetAgentDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Two that can carry a Fleet: nothing ticked before a choice. */
export const Choose: Story = {};
/** Only one can: it is ticked. */
export const OnlyClaude: Story = { parameters: asked(["claude", "gemini"]) };
/** The saved choice ticked. */
export const Saved: Story = { parameters: asked(["claude", "codex"], "codex") };
/** None installed: every row says why. */
export const NoneInstalled: Story = { parameters: asked([]) };
