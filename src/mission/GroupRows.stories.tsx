import type { Meta, StoryObj } from "@storybook/react-vite";
import { withFixtures } from "@sb/fixtures";
import { FLEET_ID, RUNNING_AGENTS, member, report, running, seedFleet, task } from "@sb/fixtures/canvas";
import { InNode, OfFleet } from "@sb/fixtures/canvasViews";
import { GroupRows } from "./GroupRows";
import type { Mission, SharedGroup } from "./mission";
import { groupsOf } from "./sharedGroups";

const role = { name: "Reviewer", shared: true as const };
const review = (record?: Omit<SharedGroup, "branch">, done = true) =>
  running({
    plan: [task("Review the endpoints", { role, phase: "Review" }), task("Review the page", { role, phase: "Review" })],
    members: [
      member("Hulk", "Review the endpoints", { shared: true, branch: "dummyplane/review", worktree: "D:/Projects/example-project.worktrees/review", ...(done ? { report: report("Endpoints reviewed.") } : {}) }),
      member("Thor", "Review the page", { shared: true, branch: "dummyplane/review", worktree: "D:/Projects/example-project.worktrees/review", ...(done ? { report: report("Page reviewed.") } : {}) }),
    ],
    queue: [],
    ...(record ? { groups: [{ branch: "dummyplane/review", ...record }] } : {}),
  });

const fleet = (value: () => Mission) => withFixtures({ agents: RUNNING_AGENTS, apply: () => seedFleet(value()) });

const meta = {
  title: "Fleet/GroupRows",
  component: GroupRows,
  args: { nodeId: FLEET_ID, mission: review(), groups: [], who: true },
  render: () => (
    <InNode>
      <OfFleet>{(mission) => <GroupRows nodeId={FLEET_ID} mission={mission} groups={groupsOf(mission)} who />}</OfFleet>
    </InNode>
  ),
  parameters: fleet(() => review()),
} satisfies Meta<typeof GroupRows>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Its agents reported: the commit is due. */
export const Due: Story = {};
/** Waiting for an agent still at work. */
export const Held: Story = { parameters: fleet(() => review(undefined, false)) };
/** Committed, not merged yet. */
export const Committed: Story = { parameters: fleet(() => review({ commit: "a1b2c3d" })) };
/** Merged into the mission's branch. */
export const Merged: Story = { parameters: fleet(() => review({ commit: "a1b2c3d", merged: true })) };
/** The merge conflicted: the files. */
export const Conflict: Story = { parameters: fleet(() => review({ commit: "a1b2c3d", conflictAt: Date.now(), conflicts: ["src/auth.ts", "src/app.tsx"] })) };
/** The commit took in files outside the reports folder. */
export const Outside: Story = { parameters: fleet(() => ({ ...review({ commit: "a1b2c3d", outside: ["notes/scratch.md"] }), folders: { reports: "docs/missions/sign-in" } })) };
