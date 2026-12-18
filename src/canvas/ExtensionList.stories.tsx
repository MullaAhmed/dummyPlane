import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { userEvent, within } from "storybook/test";
import { withFixtures, type AgentSeed } from "@sb/fixtures";
import { exampleExtensions } from "@sb/fixtures/canvasPanel";
import { InPanel } from "@sb/fixtures/canvasViews";
import { ExtensionList, ExtensionListView, Note, type ExtensionKind, type ExtensionLists } from "./ExtensionList";

const AGENT: AgentSeed = { id: "t-hulk", name: "Hulk", state: "ready" };
const data = exampleExtensions();

function Panel({ kind, lists }: { kind: ExtensionKind; lists: ExtensionLists }) {
  return (
    <InPanel width={336}>
      <div className="flex max-h-96 flex-col">
        <ExtensionList nodeId={AGENT.id} kind={kind} cwd="D:/Projects/example-project" saved={null} choice={undefined} lists={lists} onRetry={() => {}} />
      </div>
    </InPanel>
  );
}

/** The list as an agent preset's editor keeps it: a checkbox a row. */
function Checkboxes() {
  const [on, setOn] = useState(() => new Set(["code-review", "frontend-design"]));
  return (
    <InPanel width={420}>
      <div className="flex max-h-96 flex-col">
        <ExtensionListView
          kind="skills"
          items={data.skills}
          stateOf={(item) => ({ on: on.has(item.id), locked: false })}
          onToggle={(item, next) => setOn((was) => new Set(next ? [...was, item.id] : [...was].filter((id) => id !== item.id)))}
          onSwitchAll={(shown, next) => setOn(new Set(next ? shown.map((s) => s.id) : []))}
        />
      </div>
    </InPanel>
  );
}

const meta = {
  title: "Canvas/ExtensionList",
  component: ExtensionList,
  args: { nodeId: AGENT.id, kind: "skills", cwd: "D:/Projects/example-project", saved: null, choice: undefined, lists: { state: "ready", data }, onRetry: () => {} },
  render: (args) => <Panel kind={args.kind} lists={args.lists} />,
  parameters: { docs: { story: { height: "480px" } }, ...withFixtures({ agents: [AGENT] }) },
} satisfies Meta<typeof ExtensionList>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Ten skills: the search field shows; one from a plugin is fixed. */
export const Skills: Story = {};
/** Plugins: off ones can be switched on. */
export const Plugins: Story = { args: { kind: "plugins" } };
/** MCP servers: dummyPlane's own always on. */
export const McpServers: Story = { args: { kind: "mcp" } };
/** Subagents. */
export const Subagents: Story = { args: { kind: "agents" } };
/** A search that finds nothing. */
export const NoMatch: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.type(within(canvasElement).getByRole("textbox"), "zzz");
  },
};
/** Being read. */
export const Loading: Story = { args: { lists: { state: "loading" } } };
/** Could not be read: a retry. */
export const Error: Story = { args: { lists: { state: "error", message: "claude: command not found" } } };
/** A folder with none: what nothing on disk names is still said. */
export const Empty: Story = { args: { lists: { state: "ready", data: { skills: [], plugins: [], mcp: [], agents: [] } } } };
/** The view an agent preset's editor keeps: checkboxes. */
export const PresetLook: Story = { render: () => <Checkboxes /> };
/** The quiet line a list says things with. */
export const QuietNote: Story = {
  render: () => (
    <InPanel width={300}>
      <Note>Loading…</Note>
      <Note>claude.ai connectors are not listed here.</Note>
    </InPanel>
  ),
};
