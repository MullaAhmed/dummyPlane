import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { LONG_TEXT } from "@sb/fixtures";
import { OptionItem, OptionList } from "./OptionList";

/** The list keeps its choice, as its owner would. */
function Choosing({ first, options }: { first: string; options: { value: string; label: string; help?: string; disabled?: boolean }[] }) {
  const [value, setValue] = useState(first);
  return (
    <div className="w-80 rounded-lg border border-dp-line bg-dp-surface p-2">
      <OptionList label="Where the agent works" value={value} onValueChange={setValue}>
        {options.map((option) => (
          <OptionItem key={option.value} {...option} />
        ))}
      </OptionList>
    </div>
  );
}

const PLAIN = [
  { value: "folder", label: "This folder" },
  { value: "worktree", label: "A new worktree" },
  { value: "branch", label: "A new branch" },
];

const meta = {
  title: "Primitives/OptionList",
  component: OptionList,
  args: { label: "Where the agent works", value: "folder", onValueChange: () => {}, children: null },
  render: () => <Choosing first="folder" options={PLAIN} />,
} satisfies Meta<typeof OptionList>;

export default meta;
type Story = StoryObj<typeof meta>;

/** One choice among a few: a radio dot, filled when chosen. */
export const Default: Story = {};

/** With a line of help under each label. */
export const WithHelp: Story = {
  render: () => (
    <Choosing
      first="worktree"
      options={[
        { value: "folder", label: "This folder", help: "It works beside the others, on the same files." },
        { value: "worktree", label: "A new worktree", help: "A copy of the project on its own branch." },
        { value: "branch", label: "A new branch", help: "The same folder, switched to a new branch." },
      ]}
    />
  ),
};

/** One option out of reach, said why. */
export const Disabled: Story = {
  render: () => (
    <Choosing
      first="folder"
      options={[
        { value: "folder", label: "This folder" },
        { value: "worktree", label: "A new worktree", help: "This folder is not a git repository.", disabled: true },
      ]}
    />
  ),
};

/** Labels and help far too long: they wrap, the dot stays on the first line. */
export const LongText: Story = {
  render: () => <Choosing first="long" options={[{ value: "long", label: LONG_TEXT, help: LONG_TEXT }, ...PLAIN.slice(0, 1)]} />,
};
