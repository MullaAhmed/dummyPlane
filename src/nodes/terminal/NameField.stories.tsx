import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { LONG_TEXT } from "@sb/fixtures";
import { NameField } from "./NameField";

/** The field in a header's row, its editing held by the story. */
function Field({ value, editing, detail, width = 320 }: { value: string; editing: boolean; detail?: string; width?: number }) {
  const [name, setName] = useState(value);
  const [open, setOpen] = useState(editing);
  return (
    <div className="flex h-9 items-center gap-2 rounded-lg border border-dp-line bg-dp-terminal-head px-3" style={{ width }}>
      <NameField value={name} detail={detail} editing={open} onEditingChange={setOpen} onCommit={(next) => next && setName(next)} />
    </div>
  );
}

const meta = {
  title: "Nodes/Terminal/NameField",
  component: NameField,
  args: { value: "Hulk", editing: false, onEditingChange: () => {}, onCommit: () => {} },
  render: (args) => <Field value={args.value} editing={args.editing} detail={args.detail} />,
  parameters: { docs: { story: { height: "100px" } } },
} satisfies Meta<typeof NameField>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Read: a double-click edits it. */
export const Read: Story = { args: { detail: "Sign-in rework" } };
/** Editing: the text selected; Enter keeps, Escape cancels. */
export const Editing: Story = { args: { editing: true } };
/** A long name is cut. */
export const Long: Story = { args: { value: LONG_TEXT } };
