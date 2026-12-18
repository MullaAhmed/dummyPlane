import type { Meta, StoryObj } from "@storybook/react-vite";
import { withFixtures, type AgentSeed, type Fixtures } from "@sb/fixtures";
import { NodeBox, nodeRecord, payloadOf, seedRecords } from "@sb/fixtures/nodes";
import { canvasStore } from "@/canvas/canvasStore";
import { useActivity } from "@/store/agentActivity";
import { terminalOf, useNodes } from "@/store/nodes";
import { useTerminalStatus } from "@/store/terminalStatus";
import { uiStore } from "@/store/ui";
import { AgentFoot } from "./AgentFoot";

const seed = (id: string, state: AgentSeed["state"], patch: Partial<AgentSeed> = {}): AgentSeed => ({ id, name: "Hulk", state, minutes: 4, ...patch, payload: { title: "Sign-in rework", ...patch.payload } });

/** The foot as the node draws it, its payload and state read from the stores. */
function Live({ nodeId }: { nodeId: string }) {
  const payload = useNodes((s) => terminalOf(s.nodes[nodeId]));
  const status = useTerminalStatus(nodeId);
  const activity = useActivity(nodeId);
  return payload ? <AgentFoot nodeId={nodeId} payload={payload} status={status} activity={activity} /> : null;
}

function story(s: AgentSeed, fixtures: Fixtures = {}, width = 560) {
  return {
    render: () => (
      <NodeBox width={width} height={33}>
        <Live nodeId={s.id} />
      </NodeBox>
    ),
    parameters: withFixtures({ ...fixtures, agents: [s, ...(fixtures.agents ?? [])] }),
  };
}

const meta = {
  title: "Nodes/Terminal/AgentFoot",
  component: AgentFoot,
  args: { nodeId: "af-working", payload: payloadOf(seed("af-working", "working")), status: { state: "running" } },
  parameters: { docs: { story: { height: "100px" } } },
} satisfies Meta<typeof AgentFoot>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Working: the dot, the state, for how long, then Router and Link. */
export const Working: Story = story(seed("af-working", "working"));
/** It waits for the user. */
export const Waiting: Story = story(seed("af-waiting", "waiting", { minutes: 1 }));
/** At rest. */
export const Ready: Story = story(seed("af-ready", "ready", { minutes: 32 }));
/** Its report: done. */
export const Done: Story = story(seed("af-done", "done"));
/** Its report: blocked. */
export const Blocked: Story = story(seed("af-blocked", "blocked"));
/** Its report: failed. */
export const Failed: Story = story(seed("af-failed", "failed"));
/** Its process ended. */
export const Stopped: Story = story(seed("af-stopped", "stopped"));
/** A process that could not start: its message in the label's tooltip. */
export const Errored: Story = { name: "Error", ...story(seed("af-error", "error")) };
/** In a worktree of its own: its name and branch. */
export const Worktree: Story = story(seed("af-worktree", "working"), {
  ipc: { git_worktree: { root: "D:/Projects/example-project.worktrees/auth-fix", branch: "dummyplane/auth-fix", linked: true } },
});
/** Commanded by a Fleet: "from" its name. */
export const FromFleet: Story = story(seed("af-fleet", "working"), {
  apply: () => {
    seedRecords({ "f-1": nodeRecord("fleet", { name: "Atlas" }) });
    canvasStore.setState({ links: { "f-1": { groupIds: [], nodeIds: ["af-fleet"] } } });
  },
});
/** The Link mode on: its button reads Done. */
export const Linking: Story = story(seed("af-linking", "ready"), { apply: () => uiStore.getState().setLinking("af-linking") });
/** An agent of a CLI the router has nothing for: the switch greyed, with why. */
export const RouterInert: Story = story(seed("af-inert", "ready", { agent: "custom" }));
/** A narrow node: the facts are cut before the state. */
export const Narrow: Story = story(seed("af-narrow", "working"), { ipc: { git_worktree: { root: "D:/Projects/example-project.worktrees/a-very-long-worktree-name", branch: "dummyplane/a-very-long-branch-name", linked: true } } }, 320);
/** The Decider's line: whom it answers for, no worktree, no Router, no Link. */
export const Decider: Story = story(seed("af-decider", "ready", { name: "Decider", payload: { title: "Decider", decider: true } }), {
  agents: [
    { id: "af-auto1", name: "Thor", state: "working", payload: { autonomous: true } },
    { id: "af-auto2", name: "Wanda", state: "ready", payload: { autonomous: true } },
  ],
});
