import type { Meta, StoryObj } from "@storybook/react-vite";
import { MARKDOWN_UI, REPORT_UI } from "@sb/fixtures/nodes-outputs";
import { Markdown, Source } from "./plainParts";

const meta = {
  title: "Outputs/Markdown",
  component: Markdown,
  args: { text: MARKDOWN_UI },
  render: (args) => (
    <div className="w-[528px] rounded-xl border border-dp-line bg-dp-surface p-4 text-dp-text">
      <Markdown {...args} />
    </div>
  ),
  parameters: { docs: { story: { height: "440px" } } },
} satisfies Meta<typeof Markdown>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Text that is not OpenUI Lang, on the palette's tokens; its links open through the opener. */
export const Default: Story = {};
/** A panel's small print. */
export const Compact: Story = { args: { compact: true } };
/** A panel's reading step. */
export const Reading: Story = { args: { reading: true } };
/** Nothing. */
export const Empty: Story = { args: { text: "" } };
/** The raw source of a program that did not draw: monospace, scrolling past 24rem. */
export const RawSource: Story = {
  render: () => (
    <div className="w-[528px]">
      <Source text={REPORT_UI} />
    </div>
  ),
};
