import type { Meta, StoryObj } from "@storybook/react-vite";
import { PROJECT_ID, exampleProjects, fails, withFixtures } from "@sb/fixtures";
import { inPane, memoryIpc } from "@sb/fixtures/settings";
import { OverviewView } from "./OverviewView";

const meta = {
  title: "Memory/OverviewView",
  component: OverviewView,
  args: { projectId: PROJECT_ID },
  decorators: [inPane(760)],
  parameters: { docs: { story: { height: "800px" } }, ...withFixtures({ projects: exampleProjects(), ipc: memoryIpc() }) },
} satisfies Meta<typeof OverviewView>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Every part with something in it, and what a launch reads. */
export const Full: Story = {};

/** Nothing yet. */
export const Empty: Story = { parameters: withFixtures({ projects: exampleProjects(), ipc: memoryIpc({ facts: [], instructions: "", notes: [] }) }) };

/** Instructions longer than a launch reads. */
export const OverBudget: Story = {
  parameters: withFixtures({ projects: exampleProjects(), ipc: memoryIpc({ instructions: "- A rule that is long enough to count. ".repeat(160) }) }),
};

/** A part that could not be read says so. */
export const ReadFailed: Story = {
  parameters: withFixtures({ projects: exampleProjects(), ipc: { ...memoryIpc(), memory_learned: fails("io", "The memory folder could not be read.") } }),
};

/** Still reading. */
export const Reading: Story = { parameters: withFixtures({ projects: exampleProjects(), ipc: { ...memoryIpc(), memory_learned: () => new Promise(() => {}) } }) };
