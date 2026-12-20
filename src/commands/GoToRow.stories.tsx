import type { Meta, StoryObj } from "@storybook/react-vite";
import { EXAMPLE_AGENTS, EXAMPLE_GROUPS, LONG_TEXT, withFixtures } from "@sb/fixtures";
import { ROLES } from "@/agents/roles";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import type { GoToItem } from "./goTo";
import { GoToRow } from "./GoToRow";

/** A row as the palette holds it: 32 px, its parts in a line. */
function Line({ item }: { item: GoToItem }) {
  return (
    <div className="flex h-8 items-center gap-2 rounded-md px-2.5 text-(length:--text-ui) text-dp-text-2">
      <GoToRow item={item} />
    </div>
  );
}

function List({ items }: { items: GoToItem[] }) {
  return (
    <div className="dp-glass-strong w-[560px] rounded-lg p-1">
      {items.map((item) => (
        <Line key={item.key} item={item} />
      ))}
    </div>
  );
}

const signIn = { name: "Sign-in rework", color: ROLES.backend.color };
const terminal = (id: string, label: string, patch: Partial<GoToItem> = {}): GoToItem => ({
  key: `terminal:${id}`,
  kind: "terminal",
  label,
  keywords: [],
  targetId: id,
  agent: EXAMPLE_AGENTS.find((a) => a.id === id)?.agent ?? "claude",
  group: signIn,
  ...patch,
});

const TERMINALS = EXAMPLE_AGENTS.map((a) => terminal(a.id, a.name));
const GROUPS: GoToItem[] = [
  { key: "group:g-signin", kind: "group", label: "Sign-in rework", keywords: [], group: signIn, members: 6 },
  { key: "group:g-index", kind: "group", label: "Index the repo", keywords: [], group: { name: "Index the repo", color: ROLES.docs.color }, members: 1, elsewhere: "Backend" },
];
const FLEET: GoToItem = { key: "fleet:f-1", kind: "fleet", label: "Fleet", keywords: [], targetId: "f-1", links: 2 };
const WORKSPACE: GoToItem = { key: "workspace:w1", kind: "workspace", label: "Workspace 1", keywords: [], working: 2, current: true };
const PROJECT: GoToItem = { key: "project:p-dummyplane", kind: "project", label: "dummyPlane", keywords: [], path: "D:/Projects/dummyPlane" };

const fleet = () => {
  nodesStore.setState((s) => ({ nodes: { ...s.nodes, "f-1": { workspaceId: "w1", kind: "fleet", payload: { name: "Fleet" } } } }));
  terminalStatusStore.setState((s) => ({ statuses: { ...s.statuses, "f-1": { state: "running" } } }));
};

const meta = {
  title: "Commands/GoToRow",
  component: GoToRow,
  args: { item: TERMINALS[0] },
  render: (args) => <List items={[args.item]} />,
  parameters: withFixtures({ agents: EXAMPLE_AGENTS, groups: EXAMPLE_GROUPS, apply: fleet }),
} satisfies Meta<typeof GoToRow>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A terminal: its CLI's mark, name, CLI, group, state. */
export const Terminal: Story = {};
/** A terminal in another workspace says which. */
export const TerminalElsewhere: Story = { args: { item: terminal("t-thor", "Thor", { elsewhere: "Backend" }) } };
/** Every state the pill has, on four CLIs. */
export const TerminalStates: Story = { render: () => <List items={TERMINALS} /> };
/** A group: its colour, its members. */
export const Group: Story = { render: () => <List items={GROUPS} /> };
/** A Fleet: what it is linked to, and its state. */
export const Fleet: Story = { args: { item: FLEET } };
/** A workspace: its agents at work, and whether it is the one shown. */
export const Workspace: Story = { args: { item: WORKSPACE } };
/** A project: its folder. */
export const Project: Story = { args: { item: PROJECT } };
/** Long names and paths. */
export const LongText: Story = {
  render: () => (
    <List
      items={[
        terminal("t-hulk", LONG_TEXT),
        { ...GROUPS[0], label: LONG_TEXT },
        { ...WORKSPACE, label: LONG_TEXT },
        { ...PROJECT, path: `D:/Projects/${"a-very-long-folder-name/".repeat(6)}` },
      ]}
    />
  ),
};
