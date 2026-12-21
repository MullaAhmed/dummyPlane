import type { Meta, StoryObj } from "@storybook/react-vite";
import { Bold, Pin } from "lucide-react";
import { LONG_TEXT } from "@sb/fixtures";
import { Toggle } from "./toggle";

const VARIANTS = ["default", "outline", "choice"] as const;
const SIZES = ["xs", "sm", "default", "lg"] as const;
const SWATCHES = ["var(--dp-accent)", "var(--dp-ok)", "var(--dp-wait)", "var(--dp-danger)"];

const meta = {
  title: "Primitives/Toggle",
  component: Toggle,
  args: { children: "Pinned", variant: "default", size: "default", disabled: false },
  argTypes: {
    variant: { control: "inline-radio", options: [...VARIANTS, "swatch"] },
    size: { control: "inline-radio", options: SIZES },
  },
} satisfies Meta<typeof Toggle>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Off. */
export const Off: Story = {};

/** On: the accent's tint. */
export const On: Story = { args: { defaultPressed: true } };

/** Every variant at every size, off then on. */
export const VariantsBySize: Story = {
  render: () => (
    <div className="grid w-max grid-cols-[auto_repeat(4,auto)] items-center gap-x-6 gap-y-3 text-xs text-dp-text-2">
      <span />
      {SIZES.map((size) => (
        <span key={size} className="font-mono">
          {size}
        </span>
      ))}
      {VARIANTS.map((variant) => (
        <div key={variant} className="contents">
          <span className="font-mono">{variant}</span>
          {SIZES.map((size) => (
            <span key={size} className="flex gap-2">
              <Toggle variant={variant} size={size}>
                Off
              </Toggle>
              <Toggle variant={variant} size={size} defaultPressed>
                On
              </Toggle>
            </span>
          ))}
        </div>
      ))}
    </div>
  ),
};

/** A colour to pick (`swatch`): a round dot of the caller's colour, ringed in the accent when chosen. */
export const Swatch: Story = {
  render: () => (
    <div className="flex w-max gap-3 rounded-lg border border-dp-line bg-dp-surface p-4">
      {SWATCHES.map((color, i) => (
        <Toggle key={color} variant="swatch" defaultPressed={i === 0} aria-label={`Colour ${i + 1}`} style={{ backgroundColor: color }} />
      ))}
    </div>
  ),
};

/** With an icon, and an icon alone. */
export const WithIcon: Story = {
  render: () => (
    <div className="flex items-center gap-3">
      <Toggle variant="outline">
        <Pin data-icon="inline-start" />
        Pin
      </Toggle>
      <Toggle variant="outline" defaultPressed>
        <Pin data-icon="inline-start" />
        Pinned
      </Toggle>
      <Toggle aria-label="Bold" size="sm">
        <Bold />
      </Toggle>
      <Toggle aria-label="Bold" size="sm" defaultPressed>
        <Bold />
      </Toggle>
    </div>
  ),
};

/** Disabled, off and on. */
export const Disabled: Story = {
  render: () => (
    <div className="flex items-center gap-3">
      {VARIANTS.map((variant) => (
        <span key={variant} className="flex gap-2">
          <Toggle variant={variant} disabled>
            {variant}
          </Toggle>
          <Toggle variant={variant} disabled defaultPressed>
            {variant}
          </Toggle>
        </span>
      ))}
    </div>
  ),
};

/** Marked invalid. */
export const Invalid: Story = { args: { "aria-invalid": true, variant: "outline" } };

/** A label far too long: a toggle never wraps, so its box must cut it. */
export const LongText: Story = {
  render: () => (
    <Toggle variant="outline" className="max-w-80">
      <span className="truncate">{LONG_TEXT}</span>
    </Toggle>
  ),
};
