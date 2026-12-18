import type { Meta, StoryObj } from "@storybook/react-vite";
import { program } from "@sb/fixtures/nodes-program";

const meta = {
  title: "Outputs/EntityList",
  parameters: { docs: { story: { height: "220px" } } },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** Facts about one thing, one row each. */
export const Facts: Story = program(`root = Stack([EntityList([{left: "Branch", right: "dummyplane/sign-in", rightVariant: "text"}, {left: "Files", right: "6", rightVariant: "number"}, {left: "Tests", right: "412", rightVariant: "number"}], "default")])`);
/** Small rows. */
export const Small: Story = program(`root = Stack([EntityList([{left: "Branch", right: "dummyplane/sign-in", rightVariant: "text"}, {left: "Files", right: "6", rightVariant: "number"}], "small")])`);
