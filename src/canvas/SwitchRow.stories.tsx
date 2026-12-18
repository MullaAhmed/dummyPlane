import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { LONG_TEXT } from "@sb/fixtures";
import { InPanel } from "@sb/fixtures/canvasViews";
import { SwitchRow } from "./SwitchRow";

function Live(props: { label: string; note?: string; checked: boolean }) {
  const [checked, setChecked] = useState(props.checked);
  return (
    <InPanel width={260}>
      <SwitchRow {...props} checked={checked} onCheckedChange={setChecked} />
    </InPanel>
  );
}

const meta = {
  title: "Canvas/SwitchRow",
  component: SwitchRow,
  args: { label: "Model router", checked: false, onCheckedChange: () => {} },
  render: (args) => <Live label={args.label} note={args.note as string | undefined} checked={args.checked} />,
} satisfies Meta<typeof SwitchRow>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Off: an outlined track. */
export const Off: Story = {};
/** On: the accent. */
export const On: Story = { args: { checked: true } };
/** With its line under both. */
export const WithNote: Story = { args: { note: "Its sub-agents get the model of their task's level." } };
/** A long name and note. */
export const LongText: Story = { args: { label: LONG_TEXT, note: LONG_TEXT, checked: true } };
