import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { EXAMPLE_AGENTS, examplePresets, exampleProjects, LONG_TEXT, withFixtures, type AgentSeed } from "@sb/fixtures";
import { FLEET_ID, planned, seedFleet } from "@sb/fixtures/canvas";
import { claudeAnswers } from "@sb/fixtures/canvasPanel";
import { TerminalEdit } from "./TerminalEdit";

const ipc = claudeAnswers();
const claude: AgentSeed = { id: "t-hulk", name: "Hulk", state: "ready", payload: { model: "claude-opus-5-5" } };

const world = (agents: AgentSeed[], presets = false, more?: () => void) =>
  withFixtures({ agents, projects: exampleProjects(), ...(presets ? { presets: examplePresets() } : {}), ipc, apply: more });

function Panel({ nodeId }: { nodeId: string }) {
  return (
    <div className="dp-glass-strong flex h-[640px] w-84 flex-col overflow-hidden rounded-xl p-4">
      <TerminalEdit nodeId={nodeId} onFold={() => {}} />
    </div>
  );
}

const meta = {
  title: "Canvas/TerminalEdit",
  component: TerminalEdit,
  args: { nodeId: claude.id, onFold: () => {} },
  render: (args) => <Panel nodeId={args.nodeId} />,
  parameters: { docs: { story: { height: "700px" } }, ...world([claude], true) },
} satisfies Meta<typeof TerminalEdit>;

export default meta;
type Story = StoryObj<typeof meta>;

const tab = (name: RegExp): Story["play"] => async ({ canvasElement }) => {
  await userEvent.click(within(canvasElement).getByRole("tab", { name }));
};

/** A Claude terminal: where it stands, its name, what it runs with. */
export const Claude: Story = {};
/** Its skills. */
export const Skills: Story = { play: tab(/skills/i) };
/** Its plugins. */
export const Plugins: Story = { play: tab(/plugins/i) };
/** Its MCP servers. */
export const McpServers: Story = { play: tab(/mcp/i) };
/** A Codex terminal. */
export const Codex: Story = { args: { nodeId: "t-wanda" }, parameters: world(EXAMPLE_AGENTS) };
/** A Gemini terminal: no lists. */
export const Gemini: Story = { args: { nodeId: "t-rogue" }, parameters: world(EXAMPLE_AGENTS) };
/** A working agent. */
export const Working: Story = { parameters: world([{ ...claude, state: "working" }]) };
/** Waiting for an answer. */
export const Waiting: Story = { parameters: world([{ ...claude, state: "waiting", message: LONG_TEXT }]) };
/** A plain shell. */
export const Shell: Story = { args: { nodeId: "t-shell" }, parameters: world([{ id: "t-shell", name: "Shell", agent: "shell", state: "ready" }]) };
/** A Fleet. */
export const Fleet: Story = { args: { nodeId: FLEET_ID }, parameters: world([], false, () => seedFleet(planned())) };
/** Started from a preset: its values, named as the preset's. */
export const FromPreset: Story = { parameters: world([{ ...claude, payload: { presetId: "a3" } }], true) };
/** The preset it named is gone. */
export const DeletedPreset: Story = { parameters: world([{ ...claude, payload: { presetId: "gone" } }], true) };
/** A sub-agent: what its spawner picked. */
export const SubAgent: Story = { parameters: world([{ ...claude, payload: { extras: { skills: ["code-review"], mcpServers: ["dummyplane"], plugins: [] } } }]) };
/** A long name. */
export const LongName: Story = { parameters: world([{ ...claude, name: LONG_TEXT }]) };
