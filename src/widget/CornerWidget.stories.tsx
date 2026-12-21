import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { LONG_TEXT } from "@sb/fixtures";
import { exampleSnapshot } from "@sb/fixtures/canvasWidget";
import { CornerWidget, type CornerWidgetProps } from "./CornerWidget";

function Live(props: CornerWidgetProps) {
  const [collapsed, setCollapsed] = useState(props.collapsed);
  return (
    <div className="w-max overflow-hidden rounded-lg border border-dp-line">
      <CornerWidget {...props} collapsed={collapsed} onCollapsedChange={setCollapsed} />
    </div>
  );
}

const meta = {
  title: "Widget/CornerWidget",
  component: CornerWidget,
  args: { snapshot: exampleSnapshot(), now: Date.now(), collapsed: false, onCollapsedChange: () => {}, onGo: () => {}, onDismiss: () => {} },
  render: (args) => <Live {...args} />,
  parameters: { docs: { story: { height: "520px" } } },
} satisfies Meta<typeof CornerWidget>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Who waits, then what is unread. */
export const Open: Story = {};
/** One line. */
export const Collapsed: Story = { args: { collapsed: true } };
/** Nothing waits and nothing is unread. */
export const Quiet: Story = { args: { snapshot: exampleSnapshot({ waiting: [], unread: [], waitingTotal: 0, unreadTotal: 0 }) } };
/** Before the main window handed it anything. */
export const Loading: Story = { args: { snapshot: null } };
/** More than it lists. */
export const More: Story = { args: { snapshot: exampleSnapshot({ waitingTotal: 9, unreadTotal: 14 }) } };
/** Long words, cut. */
export const LongText: Story = {
  args: {
    snapshot: exampleSnapshot({
      waiting: [{ nodeId: "a", title: LONG_TEXT, detail: LONG_TEXT, where: `example-project › ${LONG_TEXT}`, since: Date.now() - 120_000 }],
      waitingTotal: 1,
    }),
  },
};
