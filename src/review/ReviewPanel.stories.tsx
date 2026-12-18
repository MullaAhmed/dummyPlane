import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { EXAMPLE_AGENTS, fails, exampleProjects, withFixtures } from "@sb/fixtures";
import { CHANGED, reviewIpc } from "@sb/fixtures/canvasRepo";
import type { IpcAnswers } from "@sb/fixtures";
import { reviewStore } from "./reviewStore";
import { ReviewPanel } from "./ReviewPanel";

const review = (ipc: IpcAnswers = reviewIpc(), more?: () => void) =>
  withFixtures({
    agents: EXAMPLE_AGENTS,
    projects: exampleProjects(),
    ipc,
    apply: () => {
      reviewStore.getState().open("t-hulk");
      more?.();
    },
  });

const meta = {
  title: "Review/ReviewPanel",
  component: ReviewPanel,
  render: () => (
    <div className="relative h-[760px] w-full">
      <ReviewPanel />
    </div>
  ),
  parameters: { pad: 0, docs: { story: { height: "760px" } }, ...review() },
} satisfies Meta<typeof ReviewPanel>;

export default meta;
type Story = StoryObj<typeof meta>;

/** What the agent changed: the files. */
export const Changes: Story = {};
/** A file opened: its diff, each line taking a remark. */
export const Diff: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole("button", { name: /session\.ts/ }));
  },
};
/** Remarks written, waiting to be sent together. */
export const Remarks: Story = {
  parameters: review(reviewIpc(), () =>
    reviewStore.setState({ remarks: [{ file: "src/auth/session.ts", line: 13, lineText: "  setCookie(\"session\", session.token, { httpOnly: true, secure: true });", text: "Set the cookie's max age too." }] }),
  ),
};
/** Nothing changed. */
export const Clean: Story = { parameters: review(reviewIpc([])) };
/** Never answered: reading. */
export const Loading: Story = { parameters: review({ ...reviewIpc(), review_changes: () => new Promise(() => {}) }) };
/** Outside a repository: a terminal offered, for git init. */
export const NotARepository: Story = { parameters: review({ ...reviewIpc(), review_changes: fails("io", "fatal: not a git repository (or any of the parent directories): .git") }) };
/** The files tab. */
export const Files: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole("tab", { name: /files/i }));
  },
};
/** More changes than the list holds. */
export const Truncated: Story = { parameters: review({ ...reviewIpc(), review_changes: { compared: "a1b2c3d", files: CHANGED, truncated: true } }) };
