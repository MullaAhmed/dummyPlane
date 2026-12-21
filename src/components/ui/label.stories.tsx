import type { Meta, StoryObj } from "@storybook/react-vite";
import { LONG_TEXT } from "@sb/fixtures";
import { Input } from "./input";
import { Label } from "./label";

const meta = {
  title: "Primitives/Label",
  component: Label,
  args: { children: "Project folder" },
} satisfies Meta<typeof Label>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Alone. */
export const Default: Story = {};

/** Over the field it names. */
export const WithInput: Story = {
  render: (args) => (
    <div className="grid w-80 gap-1.5">
      <Label {...args} htmlFor="sb-label-input" />
      <Input id="sb-label-input" defaultValue="D:/Projects/example-project" />
    </div>
  ),
};

/** Its group disabled: half opacity. */
export const Disabled: Story = {
  render: (args) => (
    <div data-disabled="true" className="group grid w-80 gap-1.5">
      <Label {...args} htmlFor="sb-label-disabled" />
      <Input id="sb-label-disabled" disabled />
    </div>
  ),
};

/** A label far too long wraps. */
export const LongText: Story = {
  render: () => (
    <div className="w-80">
      <Label className="leading-5">{LONG_TEXT}</Label>
    </div>
  ),
};
