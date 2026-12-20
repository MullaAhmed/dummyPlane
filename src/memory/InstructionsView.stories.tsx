import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { PROJECT_ID, exampleProjects, fails, withFixtures } from "@sb/fixtures";
import { EXAMPLE_GLOBAL_INSTRUCTIONS, inPane, memoryIpc } from "@sb/fixtures/settings";
import { InstructionsView } from "./InstructionsView";

const meta = {
  title: "Memory/InstructionsView",
  component: InstructionsView,
  args: { projectId: PROJECT_ID },
  decorators: [inPane(780)],
  parameters: {
    docs: { story: { height: "820px" } },
    ...withFixtures({ projects: exampleProjects(), settings: { "memory.instructions": EXAMPLE_GLOBAL_INSTRUCTIONS }, ipc: memoryIpc() }),
  },
} satisfies Meta<typeof InstructionsView>;

export default meta;
type Story = StoryObj<typeof meta>;

const world = (ipc = memoryIpc(), global = "") => withFixtures({ projects: exampleProjects(), settings: { "memory.instructions": global }, ipc });

/** Both written, shown as they read. */
export const Written: Story = {};

/** Nothing written: both open for typing. */
export const Empty: Story = { parameters: world(memoryIpc({ instructions: "" })) };

/** More than a launch reads: said under each. */
export const OverBudget: Story = { parameters: world(memoryIpc({ instructions: "- A rule that is long enough to count. ".repeat(140) }), "- Another rule.\n".repeat(60)) };

/** The project's file could not be read. */
export const ReadFailed: Story = { parameters: world({ ...memoryIpc(), memory_instructions: fails("io", "instructions.md could not be read.") }) };

/** The file changed on disk while it was typed: both versions offered. */
export const ChangedOnDisk: Story = {
  parameters: world({ ...memoryIpc({ instructions: "" }), memory_write_instructions: { status: "conflict", disk: "v2" } }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const [field] = await canvas.findAllByRole("textbox");
    await userEvent.type(field, "Never push to main.");
    await userEvent.keyboard("{Control>}s{/Control}");
  },
};
