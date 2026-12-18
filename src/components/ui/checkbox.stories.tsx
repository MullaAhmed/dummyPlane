import type { Meta, StoryObj } from "@storybook/react-vite";
import { LONG_TEXT } from "@sb/fixtures";
import { Checkbox } from "./checkbox";
import { Label } from "./label";

const meta = {
  title: "Primitives/Checkbox",
  component: Checkbox,
  args: { "aria-label": "Copy the skills", disabled: false },
} satisfies Meta<typeof Checkbox>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Unchecked: a box with a 3:1 border. */
export const Unchecked: Story = {};

/** Checked: the accent, with the check. */
export const Checked: Story = { args: { defaultChecked: true } };

/** Some but not all: the dash. */
export const Indeterminate: Story = { args: { checked: "indeterminate" } };

/** Disabled: half opacity. */
export const Disabled: Story = { args: { disabled: true } };

/** Marked invalid: the danger ring. */
export const Invalid: Story = { args: { "aria-invalid": true } };

/** Every state, enabled, disabled and invalid. */
export const AllStates: Story = {
  render: () => (
    <div className="grid w-max grid-cols-[auto_repeat(3,auto)] items-center gap-x-8 gap-y-4 text-xs text-dp-text-2">
      <span />
      {["off", "on", "some"].map((head) => (
        <span key={head} className="font-mono">
          {head}
        </span>
      ))}
      {[
        ["enabled", {}],
        ["disabled", { disabled: true }],
        ["invalid", { "aria-invalid": true }],
      ].map(([name, props]) => (
        <div key={name as string} className="contents">
          <span className="font-mono">{name as string}</span>
          <Checkbox {...(props as object)} aria-label={`${name} off`} />
          <Checkbox {...(props as object)} defaultChecked aria-label={`${name} on`} />
          <Checkbox {...(props as object)} checked="indeterminate" aria-label={`${name} some`} />
        </div>
      ))}
    </div>
  ),
};

/** Beside its label; a long one wraps and the box keeps its size. */
export const WithLabel: Story = {
  render: () => (
    <div className="flex w-80 flex-col gap-4">
      <div className="flex items-center gap-2">
        <Checkbox id="sb-check-short" defaultChecked />
        <Label htmlFor="sb-check-short">Copy the skills</Label>
      </div>
      <div className="flex items-start gap-2">
        <Checkbox id="sb-check-long" />
        <Label htmlFor="sb-check-long" className="leading-5">
          {LONG_TEXT}
        </Label>
      </div>
    </div>
  ),
};
