import type { Meta, StoryObj } from "@storybook/react-vite";
import { program } from "@sb/fixtures/nodes-program";

const meta = {
  title: "Outputs/Tabs",
  parameters: { docs: { story: { height: "320px" } } },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** Groups of one report, the count in each label. */
export const Counts: Story = program(`root = Stack([Tabs([TabItem("f", "Failing · 2", [t1]), TabItem("p", "Passing · 409", [TextContent("All the rest.")]), TabItem("s", "Skipped · 4", [TextContent("Four need a login.")])])])
t1 = Table([Col("Test", ["signs out", "redirects"]), Col("Status", [Tag("Failed", "danger"), Tag("Failed", "danger")])])`);
/** Many tabs on a narrow node. */
export const Many: Story = program(`root = Stack([Tabs([TabItem("a", "Endpoints", [TextContent("a")]), TabItem("b", "Page", [TextContent("b")]), TabItem("c", "Errors", [TextContent("c")]), TabItem("d", "Tests", [TextContent("d")]), TabItem("e", "Docs", [TextContent("e")]), TabItem("f", "Release", [TextContent("f")])])])`, 300);
