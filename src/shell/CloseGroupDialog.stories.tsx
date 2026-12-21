import type { Meta, StoryObj } from "@storybook/react-vite";
import { EXAMPLE_AGENTS, EXAMPLE_GROUPS, LONG_TEXT, withFixtures, type AgentSeed, type GroupSeed } from "@sb/fixtures";
import { uiStore } from "@/store/ui";
import { CloseGroupDialog } from "./CloseGroupDialog";

const asking = (groupId: string, agents: AgentSeed[] = EXAMPLE_AGENTS, groups: GroupSeed[] = EXAMPLE_GROUPS) =>
  withFixtures({ agents, groups, apply: () => uiStore.getState().setClosingGroup(groupId) });

const meta = {
  title: "Shell/CloseGroupDialog",
  component: CloseGroupDialog,
  parameters: { docs: { story: { height: "360px" } }, ...asking("g-signin") },
} satisfies Meta<typeof CloseGroupDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A named group and its agents still running. */
export const Named: Story = {};

/** A group without a name. */
export const Unnamed: Story = { parameters: asking("g-signin", EXAMPLE_AGENTS, [{ id: "g-signin", name: "" }]) };

/** A long group name and many running agents: the list wraps. */
export const LongList: Story = {
  parameters: asking(
    "g-long",
    Array.from({ length: 14 }, (_, i) => ({ id: `t-${i}`, name: `Nehemia the tester ${i + 1}`, state: "working" as const, group: "g-long" })),
    [{ id: "g-long", name: LONG_TEXT }],
  ),
};
