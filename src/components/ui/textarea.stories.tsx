import type { Meta, StoryObj } from "@storybook/react-vite";
import { LONG_TEXT } from "@sb/fixtures";
import { Textarea } from "./textarea";

const meta = {
  title: "Primitives/Textarea",
  component: Textarea,
  args: { "aria-label": "Task", disabled: false },
  render: (args) => (
    <div className="w-80">
      <Textarea {...args} />
    </div>
  ),
} satisfies Meta<typeof Textarea>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Empty: at least four lines of room. */
export const Empty: Story = {};

/** A placeholder. */
export const Placeholder: Story = { args: { placeholder: "What should the agent do?" } };

/** Filled. */
export const Filled: Story = { args: { defaultValue: "Fix the login redirect." } };

/** It grows with what it holds (`field-sizing: content`). */
export const LongText: Story = { args: { defaultValue: `${LONG_TEXT}.\n\n${LONG_TEXT}.` } };

/** Focused: the accent ring. */
export const Focused: Story = { args: { autoFocus: true, defaultValue: "Fix the login redirect." } };

/** Disabled. */
export const Disabled: Story = { args: { disabled: true, defaultValue: "Fix the login redirect." } };

/** Marked invalid. */
export const Invalid: Story = { args: { "aria-invalid": true, placeholder: "Say what the agent should do" } };
