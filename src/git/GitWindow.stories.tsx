import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { exampleProjects, fails, withFixtures, type IpcAnswers } from "@sb/fixtures";
import { repoIpc } from "@sb/fixtures/canvasRepo";
import { gitWindowStore } from "./gitWindowStore";
import { GitWindow } from "./GitWindow";

const FOLDER = "D:/Projects/example-project";

const git = (ipc: IpcAnswers = repoIpc()) =>
  withFixtures({ projects: exampleProjects(), ipc, apply: () => gitWindowStore.setState({ path: FOLDER }) });

const meta = {
  title: "Git/GitWindow",
  component: GitWindow,
  render: () => (
    <div className="relative h-[760px] w-full">
      <GitWindow />
    </div>
  ),
  parameters: { pad: 0, docs: { story: { height: "760px" } }, ...git() },
} satisfies Meta<typeof GitWindow>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Changed files, the commit message, Push. */
export const Changes: Story = {};
/** A file's diff. */
export const Diff: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click((await within(canvasElement).findAllByRole("button", { name: /session\.ts/ }))[0]!);
  },
};
/** The history, with its graph. */
export const History: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole("tab", { name: /history/i }));
  },
};
/** Nothing to commit. */
export const Clean: Story = { parameters: git(repoIpc({ files: [], ahead: 0 })) };
/** Nothing to push to: no remote. */
export const NoRemote: Story = { parameters: git(repoIpc({ upstream: null, pushTo: null, noPush: "noRemote", ahead: 0 })) };
/** Reading. */
export const Loading: Story = { parameters: git({ ...repoIpc(), repo_state: () => new Promise(() => {}) }) };
/** git failed. */
export const Failed: Story = { parameters: git({ ...repoIpc(), repo_state: fails("io", "fatal: not a git repository (or any of the parent directories): .git") }) };
