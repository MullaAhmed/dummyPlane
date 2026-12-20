import type { Meta, StoryObj } from "@storybook/react-vite";
import { program } from "@sb/fixtures/nodes-program";

const meta = {
  title: "Outputs/CardBlocks",
  parameters: { docs: { story: { height: "360px" } } },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** Row-style snippet cards. */
export const Snippets: Story = program(`root = Stack([SnippetCardBlock([SnippetCardItem("a", IconText(Icon("check"), "success", "m", "Endpoints"), Text("text", "Done", null, "text", "sm")), SnippetCardItem("b", IconText(Icon("x"), "danger", "m", "End-to-end test"), BoldText("number", "3 fail", null, "text", "sm"))], "grid", true)])`);
/** Overview cards with a figure. */
export const Overview: Story = program(`root = Stack([OverviewCardBlock([OverviewCardItem("a", IconText(Icon("check"), "success", "m", "Passed"), MetricIndicatorInline(409, "tests")), OverviewCardItem("b", Text("text", "Duration", null, "text", "sm"), MetricIndicatorInline("48 s"))], "grid", true)])`);
/** Title and body cards. */
export const Context: Story = program(`root = Stack([ContextCardBlock([ContextCardItem("a", "Endpoints", "Email and password, sign out."), ContextCardItem("b", Tag("Blocked", "warning"), "The runner needs a login.")], "grid", true)])`);
/** Composed cards. */
export const Composite: Story = program(`root = Stack([CompositeCardBlock([CompositeCardItem("a", IconText(Icon("key"), "info", "m", "Sign-in"), [TextContent("The new endpoint.")]), CompositeCardItem("b", IconText(Icon("lock"), "warning", "m", "Cookie"), [TextContent("Thirty days.")])], "grid", true)])`);
