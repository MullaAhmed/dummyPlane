import type { Meta, StoryObj } from "@storybook/react-vite";
import { fails, withFixtures } from "@sb/fixtures";
import { history } from "@sb/fixtures/canvasRepo";
import { HistoryTab } from "./HistoryTab";

const meta = {
  title: "Git/HistoryTab",
  component: HistoryTab,
  args: { path: "D:/Projects/example-project", refresh: 0 },
  render: (args) => (
    <div className="flex h-[420px] max-w-2xl flex-col overflow-hidden rounded-xl border border-dp-line">
      <HistoryTab {...args} />
    </div>
  ),
  parameters: { docs: { story: { height: "460px" } }, ...withFixtures({ ipc: { repo_history: () => history() } }) },
} satisfies Meta<typeof HistoryTab>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Commits with their graph, refs and a merge. */
export const History: Story = {};
/** No commit yet. */
export const Empty: Story = { parameters: withFixtures({ ipc: { repo_history: [] } }) };
/** Reading. */
export const Loading: Story = { parameters: withFixtures({ ipc: { repo_history: () => new Promise(() => {}) } }) };
/** git failed. */
export const Failed: Story = { parameters: withFixtures({ ipc: { repo_history: fails("io", "fatal: bad object HEAD") } }) };
