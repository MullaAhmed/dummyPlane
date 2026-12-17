import type { Meta, StoryObj } from "@storybook/react-vite";
import { Pause, Play, Plus, Trash2, X } from "lucide-react";
import { LONG_TEXT } from "@sb/fixtures";
import { Button } from "./button";

const VARIANTS = ["default", "outline", "secondary", "ghost", "destructive", "link"] as const;
const TEXT_SIZES = ["xs", "sm", "default", "lg"] as const;
const ICON_SIZES = ["icon-xs", "icon-sm", "icon", "icon-lg"] as const;

const meta = {
  title: "Primitives/Button",
  component: Button,
  args: { children: "Launch", variant: "default", size: "default", disabled: false },
  argTypes: {
    variant: { control: "inline-radio", options: VARIANTS },
    size: { control: "select", options: [...TEXT_SIZES, ...ICON_SIZES] },
  },
} satisfies Meta<typeof Button>;

export default meta;
type Story = StoryObj<typeof meta>;

/** One button, every prop on the controls. */
export const Playground: Story = {};

/** Each variant at the default size. */
export const Variants: Story = {
  render: (args) => (
    <div className="flex flex-wrap items-center gap-3">
      {VARIANTS.map((variant) => (
        <Button key={variant} {...args} variant={variant}>
          {variant}
        </Button>
      ))}
    </div>
  ),
};

/** Every variant at every text size, then at every icon size: the whole matrix. */
export const VariantsBySize: Story = {
  render: (args) => (
    <div className="grid w-max grid-cols-[auto_repeat(8,auto)] items-center gap-x-4 gap-y-3 text-xs text-dp-text-2">
      <span />
      {[...TEXT_SIZES, ...ICON_SIZES].map((size) => (
        <span key={size} className="font-mono">
          {size}
        </span>
      ))}
      {VARIANTS.map((variant) => (
        <div key={variant} className="contents">
          <span className="font-mono">{variant}</span>
          {TEXT_SIZES.map((size) => (
            <span key={size}>
              <Button {...args} variant={variant} size={size}>
                Launch
              </Button>
            </span>
          ))}
          {ICON_SIZES.map((size) => (
            <span key={size}>
              <Button {...args} variant={variant} size={size} aria-label="Add">
                <Plus />
              </Button>
            </span>
          ))}
        </div>
      ))}
    </div>
  ),
};

/** An icon before or after the words (`data-icon` trims the padding on that side). */
export const WithIcon: Story = {
  render: (args) => (
    <div className="flex flex-wrap items-center gap-3">
      <Button {...args}>
        <Play data-icon="inline-start" />
        Resume all
      </Button>
      <Button {...args} variant="outline">
        <Pause data-icon="inline-start" />
        Pause all
      </Button>
      <Button {...args} variant="destructive">
        <Trash2 data-icon="inline-start" />
        Delete
      </Button>
      <Button {...args} variant="ghost" size="sm">
        Close
        <X data-icon="inline-end" />
      </Button>
    </div>
  ),
};

/** Disabled: half opacity, no pointer. */
export const Disabled: Story = {
  render: (args) => (
    <div className="flex flex-wrap items-center gap-3">
      {VARIANTS.map((variant) => (
        <Button key={variant} {...args} variant={variant} disabled>
          {variant}
        </Button>
      ))}
    </div>
  ),
};

/** Marked invalid (`aria-invalid`): the danger ring. */
export const Invalid: Story = { args: { "aria-invalid": true, variant: "outline", children: "Choose a folder" } };

/** A label far too long: a button never wraps, so its box must give it room or cut it. */
export const LongLabel: Story = {
  render: (args) => (
    <div className="flex w-80 flex-col items-start gap-3">
      <Button {...args}>{LONG_TEXT}</Button>
      <Button {...args} className="max-w-full">
        <span className="truncate">{LONG_TEXT}</span>
      </Button>
    </div>
  ),
};
