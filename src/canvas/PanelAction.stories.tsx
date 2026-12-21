import type { Meta, StoryObj } from "@storybook/react-vite";
import { Copy, Trash2 } from "lucide-react";
import { InPanel } from "@sb/fixtures/canvasViews";
import { PanelAction } from "./PanelAction";

const meta = {
  title: "Canvas/PanelAction",
  component: PanelAction,
  args: { icon: <Copy className="size-3.5" />, label: "Duplicate", onClick: () => {} },
  render: (args) => (
    <InPanel width={220}>
      <div className="flex gap-2">
        <PanelAction {...args} />
      </div>
    </InPanel>
  ),
} satisfies Meta<typeof PanelAction>;

export default meta;
type Story = StoryObj<typeof meta>;

/** As quiet as its neighbours. */
export const Default: Story = {};
/** The destructive one: quiet until pointed at. */
export const Danger: Story = { args: { icon: <Trash2 className="size-3.5" />, label: "Delete", danger: true } };
/** Side by side, as the drawing panel's row. */
export const Row: Story = {
  render: () => (
    <InPanel width={220}>
      <div className="flex gap-2">
        <PanelAction icon={<Copy className="size-3.5" />} label="Duplicate" onClick={() => {}} />
        <PanelAction icon={<Trash2 className="size-3.5" />} label="Delete" onClick={() => {}} danger />
      </div>
    </InPanel>
  ),
};
