import type { Meta, StoryObj } from "@storybook/react-vite";
import { exampleProjects, fails, withFixtures } from "@sb/fixtures";
import { GitChip } from "./GitChip";

const git = (status: { branch: string; changed: number } | null) => withFixtures({ projects: exampleProjects(), ipc: { git_status: status } });

const meta = {
  title: "Shell/GitChip",
  component: GitChip,
  parameters: { docs: { story: { height: "120px" } } },
} satisfies Meta<typeof GitChip>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The branch and its changed files. */
export const Changes: Story = { parameters: git({ branch: "main", changed: 7 }) };
/** A clean tree: the branch alone. */
export const Clean: Story = { parameters: git({ branch: "main", changed: 0 }) };
/** A long branch name is cut; the hint gives it whole. */
export const LongBranch: Story = { parameters: git({ branch: "feature/sign-in-rework-with-session-cookies-and-end-to-end-tests", changed: 132 }) };
/** Outside a repository: no chip. */
export const NotARepository: Story = { parameters: git(null) };
/** git could not be read: no chip either. */
export const ReadFailed: Story = { parameters: withFixtures({ projects: exampleProjects(), ipc: { git_status: fails("io", "git was not found") } }) };
