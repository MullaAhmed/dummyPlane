import type { Meta, StoryObj } from "@storybook/react-vite";
import { program } from "@sb/fixtures/nodes-program";

const meta = {
  title: "Outputs/Button",
  parameters: { docs: { story: { height: "220px" } } },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** Primary, secondary, tertiary. */
export const Variants: Story = program(`root = Stack([Buttons([Button("Fix the tests", @ToAssistant("Fix the failing tests")), Button("Show the diff", @ToAssistant("Show me the diff"), "secondary"), Button("Open the docs", @OpenUrl("https://example.com/docs"), "tertiary")])])`);
/** A destructive type. */
export const Destructive: Story = program(`root = Stack([Button("Delete the old client", @ToAssistant("Delete the old client"), "primary", "destructive")])`);
/** Each size. */
export const Sizes: Story = program(`root = Stack([Buttons([Button("Extra small", @ToAssistant("a"), "secondary", "normal", "extra-small"), Button("Small", @ToAssistant("b"), "secondary", "normal", "small"), Button("Medium", @ToAssistant("c"), "secondary", "normal", "medium"), Button("Large", @ToAssistant("d"), "secondary", "normal", "large")])])`);
/** Stacked in a column. */
export const Column: Story = program(`root = Stack([Buttons([Button("Fix the three tests", @ToAssistant("Fix them")), Button("Leave them", @ToAssistant("Leave them"), "secondary")], "column")])`);
/** Icon buttons. */
export const IconButtons: Story = program(`root = Stack([IconButton("copy", Icon("copy"), @ToAssistant("copy"), "secondary"), IconButton("refresh", Icon("refresh-cw"), @ToAssistant("run again"), "tertiary", "medium", "circle")], "row")`);
