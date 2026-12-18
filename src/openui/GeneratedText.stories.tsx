import type { Meta, StoryObj } from "@storybook/react-vite";
import { BROKEN_UI, MARK, MARKDOWN_UI, REPORT_UI } from "@sb/fixtures/nodes-outputs";
import { GeneratedText } from "./GeneratedText";

const meta = {
  title: "Outputs/GeneratedText",
  component: GeneratedText,
  args: { text: REPORT_UI },
  render: (args) => (
    <div className="w-[528px] rounded-xl border border-dp-line bg-dp-surface p-4 text-dp-text">
      <GeneratedText {...args} />
    </div>
  ),
  parameters: { docs: { story: { height: "520px" } } },
} satisfies Meta<typeof GeneratedText>;

export default meta;
type Story = StoryObj<typeof meta>;

/** OpenUI Lang through the kit; without actions its Buttons are disabled. */
export const Program: Story = {};
/** With actions: the Button can be pressed. */
export const WithActions: Story = { args: { actions: { send: () => true, scope: "generated-text" } } };
/** Anything else reads as Markdown. */
export const Markdown: Story = { args: { text: MARKDOWN_UI } };
/** Markdown at a panel's small print. */
export const Compact: Story = { args: { text: MARKDOWN_UI, compact: true } };
/** Markdown at a panel's reading step. */
export const Reading: Story = { args: { text: MARKDOWN_UI, reading: true } };
/** The raw source. */
export const Source: Story = { args: { source: true } };
/** Text still arriving: a name not yet defined is not an error. */
export const Streaming: Story = { args: { text: 'root = Stack([verdict, table])\nverdict = TextCallout("info", null, "Reading the files…")' + MARK, isStreaming: true } };
/** A program with errors: what parsed, and "Show source". */
export const Broken: Story = { args: { text: BROKEN_UI } };
/** A program written with dummyPlane's old components, shown translated. */
export const Legacy: Story = { args: { text: 'root = Stack([Heading("Test run"), Row([Stat("Passed", 412, "+12 since main")]), Table(["Test", "Status"], [["signs out", Badge("Failed", "danger")]]), Callout("success", "Every check passes", "Ready")])', title: "Test run" } };
/** Empty text: nothing drawn. */
export const Empty: Story = { args: { text: "" } };
