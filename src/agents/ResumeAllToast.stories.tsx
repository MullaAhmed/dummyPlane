import type { Meta, StoryObj } from "@storybook/react-vite";
import { useEffect } from "react";
import { toast } from "sonner";
import { WORKSPACE_ID, withFixtures, type AgentSeed } from "@sb/fixtures";
import { nodeElement, seedScene } from "@sb/fixtures/agentsArea";
import { offerResumeAll } from "./ResumeAllToast";

/** The offer as the app makes it on opening a workspace: a toast, once the toaster is there. */
function Offer() {
  useEffect(() => {
    const timer = setTimeout(() => offerResumeAll(WORKSPACE_ID), 50);
    return () => {
      clearTimeout(timer);
      toast.dismiss();
    };
  }, []);
  return <div className="h-[260px]" />;
}

const stopped = (id: string, name: string, patch: AgentSeed["payload"] = {}): AgentSeed => ({
  id,
  name,
  state: "stopped",
  payload: { sessionId: `session-${id}`, ...patch },
});

const world = (agents: AgentSeed[]) =>
  withFixtures({ agents, apply: () => seedScene(agents.map((a, i) => nodeElement(a.id, "terminal", i * 760, 0))) });

const AGENTS = [stopped("t-hulk", "Hulk"), stopped("t-thor", "Thor"), stopped("t-storm", "Storm")];

const meta = {
  title: "Agents/ResumeAllToast",
  render: () => <Offer />,
  parameters: { docs: { story: { height: "260px" } }, ...world(AGENTS) },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** Three agents can take their conversation up again. */
export const Default: Story = {};

/** One. */
export const OneAgent: Story = { parameters: world(AGENTS.slice(0, 1)) };

/** Finished sub-agents stay stopped, and the offer says how many. */
export const LeavesFinished: Story = {
  parameters: world([
    ...AGENTS,
    stopped("t-wanda", "Wanda", { spawnedBy: "t-hulk", lastReport: { status: "done", summary: "4 links fixed" } }),
    stopped("t-loki", "Loki", { spawnedBy: "t-hulk", lastReport: { status: "done", summary: "Indexed" } }),
  ]),
};
