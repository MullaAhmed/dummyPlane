import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { PROJECT_ID, exampleProjects, fails, withFixtures } from "@sb/fixtures";
import { inPane, memoryIpc } from "@sb/fixtures/settings";
import { LearnedView } from "./LearnedView";

const meta = {
  title: "Memory/LearnedView",
  component: LearnedView,
  args: { projectId: PROJECT_ID },
  decorators: [inPane(760)],
  parameters: { docs: { story: { height: "800px" } }, ...withFixtures({ projects: exampleProjects(), ipc: memoryIpc() }) },
} satisfies Meta<typeof LearnedView>;

export default meta;
type Story = StoryObj<typeof meta>;

const world = (ipc = memoryIpc(), settings: Record<string, unknown> = {}) => withFixtures({ projects: exampleProjects(), settings, ipc });

/** The facts: what a launch reads, then the rest, by subject on the rail. */
export const Facts: Story = {};

/** Facts learned since it was last opened are marked. */
export const NewSinceLastSeen: Story = { parameters: world(memoryIpc(), { [`memory.seen.${PROJECT_ID}`]: "2026-12-13T00:00:00Z" }) };

/** A search that finds some. */
export const Searched: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.type(await within(canvasElement).findByRole("textbox", { name: /Search/ }), "seed");
  },
};

/** A search that finds nothing. */
export const NoResult: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.type(await within(canvasElement).findByRole("textbox", { name: /Search/ }), "zzzz");
  },
};

/** A fact being edited. */
export const Editing: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole("button", { name: "Edit the fact dev-server-port" }));
  },
};

/** None yet. */
export const Empty: Story = { parameters: world(memoryIpc({ facts: [] })) };

/** Files that were not facts are counted at the foot. */
export const Skipped: Story = { parameters: world(memoryIpc({ skipped: 3 })) };

/** Still reading. */
export const Reading: Story = { parameters: world({ ...memoryIpc(), memory_learned: () => new Promise(() => {}) }) };

/** The folder could not be read. */
export const ReadError: Story = { parameters: world({ ...memoryIpc(), memory_learned: fails("io", "The memory folder could not be read.") }) };
