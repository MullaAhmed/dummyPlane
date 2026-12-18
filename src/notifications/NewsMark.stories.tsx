import type { Meta, StoryObj } from "@storybook/react-vite";
import { EXAMPLE_AGENTS, WORKSPACE_ID, withFixtures } from "@sb/fixtures";
import { seedFleet } from "@sb/fixtures/agentsArea";
import { nodesStore, type NodeRecord } from "@/store/nodes";
import type { NotificationType, ToastKind } from "./capture";
import { AgentNewsMark, NewsMark } from "./NewsMark";

const world = withFixtures({
  agents: EXAMPLE_AGENTS,
  apply: () => {
    seedFleet("f-release", "Release crew");
    const decider = {
      workspaceId: WORKSPACE_ID,
      kind: "terminal",
      payload: { title: "Decider", name: "Decider", agent: "claude", cwd: "D:/Projects/example-project", shell: "default", command: "", decider: true },
    } as unknown as NodeRecord;
    nodesStore.setState((s) => ({ nodes: { ...s.nodes, "t-decider": decider } }));
  },
});

const meta = {
  title: "Notifications/NewsMark",
  component: NewsMark,
  args: { type: "finished", kind: "success" },
  parameters: world,
} satisfies Meta<typeof NewsMark>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A report: done. */
export const Success: Story = {};
/** A failure. */
export const Failure: Story = { args: { kind: "error" } };
/** Blocked, or partly done. */
export const Warning: Story = { args: { kind: "warning" } };
/** Plain news. */
export const Information: Story = { args: { kind: "info" } };
/** Ready, nothing reported: the resting ring. */
export const Ready: Story = { args: { kind: "plain" } };
/** A question, in the waiting colour. */
export const Question: Story = { args: { type: "question", kind: "info" } };
/** A change wears the mark of who made it. */
export const Change: Story = { args: { type: "change", kind: "plain", by: "t-wanda" } };

const ROWS: { label: string; type: NotificationType; kind: ToastKind; by?: string }[] = [
  { label: "Done", type: "finished", kind: "success" },
  { label: "Failed", type: "finished", kind: "error" },
  { label: "Blocked", type: "finished", kind: "warning" },
  { label: "Information", type: "finished", kind: "info" },
  { label: "Ready", type: "finished", kind: "plain" },
  { label: "Question", type: "question", kind: "info" },
  { label: "Board done", type: "board", kind: "success" },
  { label: "Change", type: "change", kind: "plain", by: "t-hulk" },
];

/** Every mark, on one column. */
export const All: Story = {
  render: () => (
    <ul className="grid gap-2 text-(length:--text-ui) text-dp-text">
      {ROWS.map((row) => (
        <li key={row.label} className="flex items-center gap-2.5">
          <NewsMark type={row.type} kind={row.kind} by={row.by} />
          {row.label}
        </li>
      ))}
    </ul>
  ),
};

/** `AgentNewsMark`: each CLI's mark, a Fleet's, the Decider's, and an agent gone. */
export const AgentMarks: Story = {
  render: () => (
    <ul className="grid gap-2 text-(length:--text-ui) text-dp-text">
      {[
        ["Claude", "t-hulk"],
        ["Codex", "t-wanda"],
        ["Gemini", "t-rogue"],
        ["Grok", "t-loki"],
        ["Fleet", "f-release"],
        ["Decider", "t-decider"],
        ["Gone", "t-gone"],
      ].map(([label, id]) => (
        <li key={id} className="flex items-center gap-2.5">
          <AgentNewsMark agentId={id} />
          {label}
        </li>
      ))}
    </ul>
  ),
};
