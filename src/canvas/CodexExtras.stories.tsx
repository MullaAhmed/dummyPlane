import type { Meta, StoryObj } from "@storybook/react-vite";
import { withFixtures, type AgentSeed } from "@sb/fixtures";
import { InPanel } from "@sb/fixtures/canvasViews";
import { CodexExtensionList, type Listing } from "./CodexExtras";

const AGENT: AgentSeed = { id: "t-wanda", name: "Wanda", agent: "codex", state: "ready" };

const installed: Listing = {
  state: "ready",
  installed: {
    skills: [
      { name: "code-review", description: "Review the current diff for bugs", on: true },
      { name: "frontend-design", description: "Design guidance for new interfaces", on: false },
      { name: "example-index", description: "Index a codebase into .context", on: true, plugin: "example-index@example-plugins", locked: "plugin" },
    ],
    plugins: [{ name: "example-index@example-plugins", description: "Codebase index", on: true }],
    mcpServers: [
      { name: "dummyplane", on: true, locked: "own" },
      { name: "docs-search", on: true },
      { name: "playwright", on: false },
    ],
  },
};

const meta = {
  title: "Canvas/CodexExtensionList",
  component: CodexExtensionList,
  args: { nodeId: AGENT.id, kind: "skills", listing: installed, onRetry: () => {} },
  render: (args) => (
    <InPanel width={300}>
      <CodexExtensionList {...args} />
    </InPanel>
  ),
  parameters: withFixtures({ agents: [AGENT] }),
} satisfies Meta<typeof CodexExtensionList>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Its skills, on as Codex leaves them; one from a plugin is locked. */
export const Skills: Story = {};
/** Plugins. */
export const Plugins: Story = { args: { kind: "plugins" } };
/** MCP servers: dummyPlane's own always on. */
export const McpServers: Story = { args: { kind: "mcp" } };
/** Some picked for this terminal: Back to Codex's settings. */
export const Picked: Story = { parameters: withFixtures({ agents: [{ ...AGENT, payload: { extras: { skills: ["frontend-design"] } } }] }) };
/** Read. */
export const Loading: Story = { args: { listing: { state: "loading" } } };
/** Could not be read: a retry. */
export const Error: Story = { args: { listing: { state: "error", message: "codex: command not found" } } };
/** Codex finds none. */
export const None: Story = { args: { listing: { state: "ready", installed: { skills: [], plugins: [], mcpServers: [] } } } };
