import type { Meta, StoryObj } from "@storybook/react-vite";
import { LONG_TEXT, examplePresets, exampleProjects, withFixtures, type AgentSeed, type Fixtures } from "@sb/fixtures";
import { NodeBox, payloadOf } from "@sb/fixtures/nodes";
import { accountsStore } from "@/accounts/store";
import { userEvent, within } from "storybook/test";
import { useActivity } from "@/store/agentActivity";
import { terminalOf, useNodes } from "@/store/nodes";
import { useTerminalStatus } from "@/store/terminalStatus";
import { AccountChip, ManagerBadge, TerminalHeader } from "./TerminalHeader";

const seed = (id: string, patch: Partial<AgentSeed> = {}): AgentSeed => ({
  id,
  name: "Hulk",
  state: "working",
  ramGb: 1.9,
  ...patch,
  payload: { title: "Sign-in rework", ...patch.payload },
});

/** The header as the node draws it: its payload, status and activity read from the stores. */
function Live({ nodeId, showStatus }: { nodeId: string; showStatus?: boolean }) {
  const payload = useNodes((s) => terminalOf(s.nodes[nodeId]));
  const status = useTerminalStatus(nodeId);
  const activity = useActivity(nodeId);
  if (!payload) return null;
  return <TerminalHeader nodeId={nodeId} payload={payload} status={status} activity={activity} showStatus={showStatus} onDuplicate={() => {}} onClose={() => {}} />;
}

function story(s: AgentSeed, { width = 720, showStatus = true, fixtures = {} as Fixtures } = {}) {
  return {
    render: () => (
      <NodeBox width={width} height={36}>
        <Live nodeId={s.id} showStatus={showStatus} />
      </NodeBox>
    ),
    parameters: { fixtures: { ...fixtures, agents: [s], groups: s.group ? [{ id: s.group, name: "Sign-in rework", role: "backend" as const }] : [] } },
  };
}

const meta = {
  title: "Nodes/Terminal/TerminalHeader",
  component: TerminalHeader,
  args: { nodeId: "th-default", payload: payloadOf(seed("th-default")), status: { state: "running" } },
  parameters: { docs: { story: { height: "120px" } } },
} satisfies Meta<typeof TerminalHeader>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Agent, name, memory, status, Edit, "⋯", Close. */
export const Default: Story = story(seed("th-default", { group: "g1" }));
/** With its model, a preset and a Claude profile: the chips from 28rem on. */
export const Chips: Story = story(seed("th-chips", { ramGb: 4.6, payload: { model: "claude-opus-5-5", presetId: "a3", accountId: "work" } }), {
  fixtures: {
    projects: exampleProjects(),
    presets: examplePresets(),
    apply: () => accountsStore.setState({ profiles: [{ id: "work", name: "Work", configDir: "C:/Users/example/.claude-work" }] as never, loaded: true }),
  },
});
/** Under 28rem: the chips go, the status word too, the name keeps its room. */
export const Narrow: Story = story(seed("th-narrow", { payload: { model: "claude-opus-5-5" } }), { width: 280 });
/** A sub-agent says what it was asked beside its name; one that runs its own sub-agents says Manager. */
export const SubAgentManager: Story = story(seed("th-sub", { name: "Thor", payload: { title: "Sign-in endpoints", spawnedBy: "t-x", task: "Add the email and password endpoints", coordinator: true } }));
/** A long title: the name stays whole, the task gives way first. */
export const LongTitle: Story = story(seed("th-long", { name: "Nehemia the very thorough end-to-end tester", payload: { title: LONG_TEXT, spawnedBy: "t-x", task: LONG_TEXT } }), { width: 520 });
/** Autonomous: "Auto" beside the status. */
export const Autonomous: Story = story(seed("th-auto", { payload: { autonomous: true } }));
/** The Decider: a still scale, a fixed model, no switch of CLI. */
export const Decider: Story = story(seed("th-decider", { name: "Judge", payload: { title: "Decider", decider: true, model: "claude-fable-5-2" } }));
/** The foot says the status: the header does not. */
export const WithoutStatus: Story = story(seed("th-nostatus"), { showStatus: false });
/** Each CLI's mark. */
export const Codex: Story = story(seed("th-codex", { name: "Wanda", agent: "codex", state: "waiting" }));
/** A plain shell. */
export const Shell: Story = story(seed("th-shell", { name: "Sif", agent: "shell", state: "ready" }));
/** Stopped: its status, no memory chip. */
export const Stopped: Story = story(seed("th-stopped", { state: "stopped" }));
/** Its "⋯" menu open. */
export const MenuOpen: Story = {
  ...story(seed("th-menu", { payload: { model: "claude-opus-5-5", sessionId: "00000000-0000-4000-8000-000000000002" } })),
  parameters: { ...withFixtures({ agents: [seed("th-menu", { payload: { model: "claude-opus-5-5", sessionId: "00000000-0000-4000-8000-000000000002" } })] }), docs: { story: { height: "520px" } } },
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole("button", { name: /more/i }));
  },
};
/** The agent switch open: only CLIs that start without options. */
export const AgentMenuOpen: Story = {
  ...story(seed("th-agents")),
  parameters: { ...withFixtures({ agents: [seed("th-agents")] }), docs: { story: { height: "360px" } } },
  play: async ({ canvasElement }) => {
    await userEvent.click(canvasElement.querySelector('button[aria-haspopup="menu"]') as HTMLElement);
  },
};
/** Its name being edited (double-click). */
export const Renaming: Story = {
  ...story(seed("th-rename")),
  play: async ({ canvasElement }) => {
    await userEvent.dblClick(within(canvasElement).getByText("Hulk"));
  },
};

/** The Manager badge alone (a sub-agent spawned with role "manager"). */
export const Badge: Story = { render: () => <ManagerBadge /> };
/** The account chip: a profile's name, or "Default", once a profile exists. */
export const Account: Story = {
  render: () => (
    <div className="flex gap-4">
      <AccountChip accountId="work" />
      <AccountChip />
    </div>
  ),
  parameters: withFixtures({ apply: () => accountsStore.setState({ profiles: [{ id: "work", name: "Work", configDir: "C:/Users/example/.claude-work" }] as never, loaded: true }) }),
};
