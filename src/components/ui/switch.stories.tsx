import type { Meta, StoryObj } from "@storybook/react-vite";
import { LONG_TEXT } from "@sb/fixtures";
import { Label } from "./label";
import { Switch } from "./switch";

const SIZES = ["default", "sm"] as const;

const meta = {
  title: "Primitives/Switch",
  component: Switch,
  args: { size: "default", disabled: false, "aria-label": "Autonomous mode" },
  argTypes: { size: { control: "inline-radio", options: SIZES } },
} satisfies Meta<typeof Switch>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Off: the track in the strong line colour. */
export const Off: Story = {};

/** On: the track in the accent. */
export const On: Story = { args: { defaultChecked: true } };

/** The small size, off. */
export const SmallOff: Story = { args: { size: "sm" } };

/** The small size, on. */
export const SmallOn: Story = { args: { size: "sm", defaultChecked: true } };

/** Both sizes, off, on, disabled and invalid: the whole matrix. */
export const AllStates: Story = {
  render: () => (
    <div className="grid w-max grid-cols-[auto_repeat(6,auto)] items-center gap-x-6 gap-y-4 text-xs text-dp-text-2">
      <span />
      {["off", "on", "disabled off", "disabled on", "invalid off", "invalid on"].map((head) => (
        <span key={head} className="font-mono">
          {head}
        </span>
      ))}
      {SIZES.map((size) => (
        <div key={size} className="contents">
          <span className="font-mono">{size}</span>
          <Switch size={size} aria-label={`${size} off`} />
          <Switch size={size} defaultChecked aria-label={`${size} on`} />
          <Switch size={size} disabled aria-label={`${size} disabled off`} />
          <Switch size={size} disabled defaultChecked aria-label={`${size} disabled on`} />
          <Switch size={size} aria-invalid aria-label={`${size} invalid off`} />
          <Switch size={size} aria-invalid defaultChecked aria-label={`${size} invalid on`} />
        </div>
      ))}
    </div>
  ),
};

/** Beside its label, the whole line in reach: a long label wraps and the switch keeps its size. */
export const WithLabel: Story = {
  render: () => (
    <div className="flex w-80 flex-col gap-4">
      <div className="flex items-center gap-3">
        <Switch id="sb-switch-short" defaultChecked />
        <Label htmlFor="sb-switch-short">Autonomous mode</Label>
      </div>
      <div className="flex items-start gap-3">
        <Switch id="sb-switch-long" />
        <Label htmlFor="sb-switch-long" className="leading-5">
          {LONG_TEXT}
        </Label>
      </div>
    </div>
  ),
};
