import type { Meta, StoryObj } from "@storybook/react-vite";
import { program } from "@sb/fixtures/nodes-program";

const meta = {
  title: "Outputs/Card",
  parameters: { docs: { story: { height: "300px" } } },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** A bordered group: a header, then content. */
export const Default: Story = program(`root = Stack([Card([CardHeader("Sign-in", "The endpoints and the page"), TextContent("Two endpoints, one page, one end-to-end test.")])])`);
/** card, sunk, clear. */
export const Variants: Story = program(`root = Stack([a, b, c])
a = Card([TextContent("card")], "card")
b = Card([TextContent("sunk")], "sunk")
c = Card([TextContent("clear")], "clear")`);
/** A row of figures inside. */
export const Row: Story = program(`root = Stack([Card([CardHeader("Run"), Stack([MetricIndicatorInline(409, "passed"), MetricIndicatorInline(3, "failed")], "row", "l")])])`);
/** A table inside a card. */
export const WithTable: Story = program(`root = Stack([Card([CardHeader("Failing"), Table([Col("Test", ["signs out"]), Col("Status", [Tag("Failed", "danger")])])])])`);
