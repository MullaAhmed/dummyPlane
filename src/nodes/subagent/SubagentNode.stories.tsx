import type { Meta, StoryObj } from "@storybook/react-vite";
import { LONG_TEXT, withFixtures } from "@sb/fixtures";
import { NodeBox } from "@sb/fixtures/nodes";
import { MARK } from "@sb/fixtures/nodes-outputs";
import { canvasStore } from "@/canvas/canvasStore";
import type { SubagentEntry } from "./store";
import { subagentNodesStore } from "./store";
import { SubagentNode } from "./SubagentNode";

const LINES: SubagentEntry["lines"] = [
  { kind: "prompt", text: "Find where the session cookie is set and report the file and line." },
  { kind: "tool", text: "Grep(\"Set-Cookie\", src)" },
  { kind: "result", text: "src/auth/session.ts:42\nsrc/auth/session.test.ts:18" },
  { kind: "tool", text: "Read(src/auth/session.ts)" },
  { kind: "text", text: "The cookie is set in one place; its flags are HttpOnly and SameSite=Lax." },
];
const entry = (patch: Partial<SubagentEntry>): SubagentEntry => ({ nodeId: "sa-host", agentId: "a1", agentType: "Explore", description: "Find the session cookie", state: "running", lines: LINES, elementId: "sa-1", ...patch });

const agent = (...entries: SubagentEntry[]) =>
  withFixtures({
    agents: [{ id: "sa-host", name: "Hulk", state: "working" }],
    apply: () => subagentNodesStore.setState({ agents: Object.fromEntries(entries.map((e) => [e.agentId, e])) }),
  });

const meta = {
  title: "Nodes/Subagent/SubagentNode",
  component: SubagentNode,
  args: { nodeId: "sa-1" },
  render: (args) => (
    <NodeBox>
      <SubagentNode {...args} />
    </NodeBox>
  ),
  parameters: { ...agent(entry({})), docs: { story: { height: "500px" } } },
} satisfies Meta<typeof SubagentNode>;

export default meta;
type Story = StoryObj<typeof meta>;

/** At work: its transcript, read-only, its type and what it was asked in the header. */
export const Running: Story = {};
/** Done: the text steps back to the dim ink, its report drawn on a surface of its own. */
export const DoneWithReport: Story = {
  parameters: agent(entry({ state: "done", lines: [...LINES, { kind: "report", text: 'root = Stack([Callout("success", "Found", "The cookie is set in `src/auth/session.ts:42`.")])' + MARK }] })),
};
/** Over a picture: its transcript is a terminal's body, frosted as one. */
export const OverPicture: Story = { globals: { ground: "aurora" } };
/** No line yet. */
export const NoLines: Story = { parameters: agent(entry({ lines: [] })) };
/** A failed tool call in red. */
export const WithError: Story = { parameters: agent(entry({ lines: [...LINES.slice(0, 2), { kind: "error", text: "rg: src/legacy: No such file or directory" }] })) };
/** One spawned by another subagent: "from" its parent's type. */
export const Nested: Story = { parameters: agent(entry({ agentType: "Plan", parentAgentId: "a0" }), { ...entry({}), agentId: "a0", agentType: "general-purpose", elementId: "sa-0" }) };
/** Its session ended: its entry is gone. */
// The file's fixtures merge field by field: `apply` has to be replaced, not left out.
export const Ended: Story = { parameters: withFixtures({ apply: () => {} }) };
/** A long description, and a narrow node. */
export const Narrow: Story = {
  render: (args) => (
    <NodeBox width={360}>
      <SubagentNode {...args} />
    </NodeBox>
  ),
  parameters: agent(entry({ description: LONG_TEXT })),
};
/** Selected. */
export const Selected: Story = {
  parameters: agent(entry({})),
  play: async () => canvasStore.setState((s) => ({ view: { ...s.view, selectedIds: ["sa-1"] } })),
};
