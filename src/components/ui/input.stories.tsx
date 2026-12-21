import type { Meta, StoryObj } from "@storybook/react-vite";
import { LONG_TEXT } from "@sb/fixtures";
import { Input } from "./input";

const meta = {
  title: "Primitives/Input",
  component: Input,
  args: { "aria-label": "Name", disabled: false },
  render: (args) => (
    <div className="w-80">
      <Input {...args} />
    </div>
  ),
} satisfies Meta<typeof Input>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Empty, at rest. */
export const Empty: Story = {};

/** A placeholder, in the third ink. */
export const Placeholder: Story = { args: { placeholder: "Name the terminal" } };

/** Filled. */
export const Filled: Story = { args: { defaultValue: "Hulk" } };

/** A value far too long stays on one line. */
export const LongText: Story = { args: { defaultValue: LONG_TEXT } };

/** Focused: the accent ring. */
export const Focused: Story = { args: { autoFocus: true, defaultValue: "Thor" } };

/** Disabled. */
export const Disabled: Story = { args: { disabled: true, defaultValue: "Wanda" } };

/** Marked invalid: the danger border and ring. */
export const Invalid: Story = { args: { "aria-invalid": true, defaultValue: "a name with / in it" } };

/** The other types: password, number, search and file. */
export const Types: Story = {
  render: () => (
    <div className="flex w-80 flex-col gap-3">
      <Input aria-label="Password" type="password" defaultValue="secret-value" />
      <Input aria-label="Number" type="number" defaultValue={6} />
      <Input aria-label="Search" type="search" placeholder="Search" />
      <Input aria-label="File" type="file" />
    </div>
  ),
};
