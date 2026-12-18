import type { Meta, StoryObj } from "@storybook/react-vite";
import { program } from "@sb/fixtures/nodes-program";

const meta = {
  title: "Outputs/CardHeader",
  parameters: { docs: { story: { height: "160px" } } },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** A Card's title and subtitle. */
export const TitleAndSubtitle: Story = program(`root = Stack([Card([CardHeader("Sign-in rework", "Three tasks")])])`);
/** Title only. */
export const TitleOnly: Story = program(`root = Stack([Card([CardHeader("Sign-in rework")])])`);
