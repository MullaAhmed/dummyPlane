import type { Meta, StoryObj } from "@storybook/react-vite";
import { program } from "@sb/fixtures/nodes-program";

const meta = {
  title: "Outputs/TextContent",
  parameters: { docs: { story: { height: "260px" } } },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** Each size. */
export const Sizes: Story = program(`root = Stack([a, b, c, d, e])
a = TextContent("Small", "small")
b = TextContent("Default", "default")
c = TextContent("Large", "large")
d = TextContent("Small heavy", "small-heavy")
e = TextContent("Large heavy", "large-heavy")`);
/** With inline Markdown. */
export const Markdown: Story = program(`root = Stack([TextContent("The cookie lasts **30 days**, renewed on \`use\`.")])`);
/** Long text wraps. */
export const Long: Story = program(`root = Stack([TextContent("Rework the sign-in flow end to end: the email and password endpoints, the session cookie, the page and its errors, then an end-to-end test that signs in, signs out and signs in again.")])`, 320);
