import type { Meta, StoryObj } from "@storybook/react-vite";
import { ToggleGroup, ToggleGroupItem } from "./toggle-group";

const DAYS = ["Today", "Week", "Month"];
const SIZES = ["xs", "sm", "default", "lg"] as const;
const SWATCHES = ["var(--dp-accent)", "var(--dp-ok)", "var(--dp-wait)", "var(--dp-danger)"];

const itemsOf = (days: string[]) =>
  days.map((day) => (
    <ToggleGroupItem key={day} value={day}>
      {day}
    </ToggleGroupItem>
  ));
const items = itemsOf(DAYS);

const meta = {
  title: "Primitives/ToggleGroup",
  component: ToggleGroup,
  args: { type: "single", defaultValue: "Week", "aria-label": "Due", variant: "default", size: "default", spacing: 2, orientation: "horizontal" },
  argTypes: {
    variant: { control: "inline-radio", options: ["default", "outline", "choice", "swatch"] },
    size: { control: "inline-radio", options: SIZES },
    spacing: { control: "number" },
  },
  render: (args) => <ToggleGroup {...args}>{items}</ToggleGroup>,
} satisfies Meta<typeof ToggleGroup>;

export default meta;
type Story = StoryObj<typeof meta>;

/** One of a few. */
export const Single: Story = {};

/** Several at once. */
export const Multiple: Story = { args: { type: "multiple", defaultValue: ["Today", "Month"], variant: "outline" } };

/** Joined (`spacing={0}`), outlined: one bar, its ends rounded. */
export const Joined: Story = { args: { variant: "outline", spacing: 0 } };

/** The house look of one of a few (`choice`): filters, due dates, widths. */
export const Choice: Story = { args: { variant: "choice", size: "sm", spacing: 0.5 } };

/** Vertical. */
export const Vertical: Story = { args: { orientation: "vertical", variant: "outline", spacing: 0 } };

/** Disabled. */
export const Disabled: Story = { args: { disabled: true, variant: "outline" } };

/** Colours to pick (`swatch`): the chosen one ringed. */
export const Swatch: Story = {
  render: () => (
    <div className="w-max rounded-lg border border-dp-line bg-dp-surface p-4">
      <ToggleGroup type="single" variant="swatch" defaultValue={SWATCHES[1]} aria-label="Colour" spacing={3}>
        {SWATCHES.map((color, i) => (
          <ToggleGroupItem key={color} value={color} aria-label={`Colour ${i + 1}`} style={{ backgroundColor: color }} />
        ))}
      </ToggleGroup>
    </div>
  ),
};

/** Every variant, joined and spaced, at every size (two items each, so the four sizes fit side by side). */
export const VariantsBySize: Story = {
  render: () => (
    <div className="grid w-max grid-cols-[auto_repeat(4,auto)] items-center gap-x-6 gap-y-3 text-xs text-dp-text-2">
      <span />
      {SIZES.map((size) => (
        <span key={size} className="font-mono">
          {size}
        </span>
      ))}
      {(["default", "outline", "choice"] as const).flatMap((variant) =>
        [0, 2].map((spacing) => (
          <div key={`${variant}-${spacing}`} className="contents">
            <span className="font-mono">
              {variant}, {spacing === 0 ? "joined" : "spaced"}
            </span>
            {SIZES.map((size) => (
              <ToggleGroup key={size} type="single" defaultValue="Week" variant={variant} size={size} spacing={spacing} aria-label={`${variant} ${size}`}>
                {itemsOf(DAYS.slice(0, 2))}
              </ToggleGroup>
            ))}
          </div>
        )),
      )}
    </div>
  ),
};
