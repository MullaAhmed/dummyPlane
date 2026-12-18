import type { Meta, StoryObj } from "@storybook/react-vite";
import { program } from "@sb/fixtures/nodes-program";

const meta = {
  title: "Outputs/Progress",
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** A ratio against its limit. */
export const Default: Story = program(`root = Stack([Progress(34, 120, "Files migrated")])`);
/** Each tone. */
export const Tones: Story = program(`root = Stack([a, b, c, d, e])
a = Progress(30, 100, "Neutral", "neutral")
b = Progress(45, 100, "Info", "info")
c = Progress(100, 100, "Success", "success")
d = Progress(70, 100, "Warning", "warning")
e = Progress(92, 100, "Danger", "danger")`);
/** Nothing done yet. */
export const Empty: Story = program(`root = Stack([Progress(0, 12, "Tasks")])`);
/** Without a label, the limit 100. */
export const NoLabel: Story = program(`root = Stack([Progress(64)])`);
