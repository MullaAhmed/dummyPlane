import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent } from "storybook/test";
import { exampleProjects, withFixtures } from "@sb/fixtures";
import { ensureSetupApproved } from "../setupApproval";
import FreshChatDialog from "./FreshChatDialog";
import { freshStore, type FreshState } from "./freshStore";
import { SetupApproval } from "./SetupApproval";

const ipc = {
  worktrees_branches: [
    { name: "main", isDefault: true },
    { name: "develop", isDefault: false },
  ],
  worktrees_project_file: { setup: [] },
};
const at = (state: FreshState) => withFixtures({ projects: exampleProjects(), ipc, apply: () => freshStore.setState({ state, shown: true }) });
const BRANCH = "fix-the-sign-in-page";
const WORDS = "Fix the sign-in page";

const meta = {
  title: "Worktrees/FreshChatDialog",
  component: FreshChatDialog,
  parameters: { docs: { story: { height: "600px" } }, ...at({ step: "asked" }) },
  beforeEach: () => () => freshStore.setState({ state: null, shown: false }),
} satisfies Meta<typeof FreshChatDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Asked: Story = {};
/** The branch is named as the words are written. */
export const Written: Story = {
  play: async () => {
    for (let i = 0; i < 40 && !document.querySelector("input"); i++) await new Promise((done) => setTimeout(done, 50));
    await userEvent.type(document.querySelector("input")!, WORDS);
  },
};
export const Failed: Story = { parameters: at({ step: "failed", words: WORDS, error: "The disk is full" }) };
export const Running: Story = { parameters: at({ step: "running", words: WORDS, branch: BRANCH }) };
/** A command failed: the worktree stands, and the chat can open there all the same. */
export const CommandFailed: Story = {
  parameters: at({
    step: "left",
    words: WORDS,
    branch: BRANCH,
    cwd: "D:/Projects/example-project.worktrees/fix-the-sign-in-page",
    workspaceId: "w",
    left: { why: "stopped", command: "pnpm install --frozen-lockfile", output: "ERR_PNPM_OUTDATED_LOCKFILE  Cannot install with \"frozen-lockfile\" because pnpm-lock.yaml is not up to date" },
  }),
};
/** The question before a project's commands run: each whole, the safe answer first. */
export const Approval: Story = {
  render: () => <SetupApproval />,
  parameters: withFixtures({ projects: exampleProjects(), ipc }),
  play: async () => {
    // The window listens from its first effect on: a question asked before is a no.
    await new Promise((done) => setTimeout(done, 300));
    void ensureSetupApproved({
      project: "example-project",
      read: () => Promise.resolve([{ command: "pnpm install --frozen-lockfile", approved: false }, { command: "node scripts/fetch\u202e-tools.mjs", approved: false }]),
      approve: () => Promise.resolve(),
    });
  },
};
