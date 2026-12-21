import type { Meta, StoryObj } from "@storybook/react-vite";
import { program } from "@sb/fixtures/nodes-program";

const meta = {
  title: "Outputs/ListBlock",
  parameters: { docs: { story: { height: "260px" } } },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** A numbered list of items. */
export const Numbered: Story = program(`root = Stack([ListBlock([ListItem("Read the auth code", "Two files"), ListItem("Patch the guard", "Keep the query"), ListItem("Run the tests")])])`);
/** Items with an action. */
export const WithActions: Story = program(`root = Stack([ListBlock([ListItem("Fix the redirect", "3 tests fail", null, "Fix", @ToAssistant("Fix it")), ListItem("Write the docs", "Not started", null, "Start", @ToAssistant("Write them"))], "number", "small")])`);
