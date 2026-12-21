import type { Meta, StoryObj } from "@storybook/react-vite";
import { fails, withFixtures } from "@sb/fixtures";
import { CHANGED, DIFF } from "@sb/fixtures/canvasRepo";
import { GitDiff } from "./GitDiff";

const meta = {
  title: "Git/GitDiff",
  component: GitDiff,
  args: { path: "D:/Projects/example-project", file: CHANGED[0]!, refresh: 0 },
  render: (args) => (
    <div className="flex h-[360px] max-w-2xl overflow-hidden rounded-xl border border-dp-line">
      <GitDiff {...args} />
    </div>
  ),
  parameters: { docs: { story: { height: "400px" } }, ...withFixtures({ ipc: { review_file_diff: DIFF } }) },
} satisfies Meta<typeof GitDiff>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A file's changes against HEAD, read-only. */
export const Diff: Story = {};
/** Reading. */
export const Loading: Story = { parameters: withFixtures({ ipc: { review_file_diff: () => new Promise(() => {}) } }) };
/** A binary file. */
export const Binary: Story = { parameters: withFixtures({ ipc: { review_file_diff: "diff --git a/public/logo.png b/public/logo.png\nBinary files a/public/logo.png and b/public/logo.png differ\n" } }) };
/** No change to its content. */
export const Unchanged: Story = { parameters: withFixtures({ ipc: { review_file_diff: "" } }) };
/** Could not be read. */
export const Failed: Story = { parameters: withFixtures({ ipc: { review_file_diff: fails("io", "fatal: ambiguous argument 'HEAD'") } }) };
