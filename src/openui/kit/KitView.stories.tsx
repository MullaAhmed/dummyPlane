import type { Meta, StoryObj } from "@storybook/react-vite";
import { REPORT_UI, verdictUi } from "@sb/fixtures/nodes-outputs";
import { KitView } from "./KitView";

const meta = {
  title: "Outputs/KitView",
  component: KitView,
  args: { text: REPORT_UI },
  render: (args) => (
    <div className="w-[528px] rounded-xl border border-dp-line bg-dp-surface p-4 text-dp-text">
      <KitView {...args} />
    </div>
  ),
  parameters: { docs: { story: { height: "520px" } } },
} satisfies Meta<typeof KitView>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A program of the kit in the app's palette. */
export const Default: Story = {};
/** The compact theme, for a panel. */
export const Compact: Story = { args: { compact: true } };
/** A short one. */
export const Short: Story = { args: { text: verdictUi("success", "All checks pass") } };
/** A program with no root: nothing. */
export const Nothing: Story = { args: { text: "" } };
