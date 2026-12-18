import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState, type ComponentProps } from "react";
import { Slider } from "./slider";

const LEVELS = ["Low", "Medium", "High", "Extreme"];

/** The slider with its value in words beside it. */
function Levels(props: ComponentProps<typeof Slider>) {
  const [level, setLevel] = useState(props.defaultValue?.[0] ?? 1);
  return (
    <div className="grid gap-2">
      <Slider {...props} min={0} max={3} step={1} notched value={[level]} onValueChange={([next]) => setLevel(next)} thumbLabel="Level" valueText={LEVELS[level]} />
      <span className="text-xs text-dp-text-2">{LEVELS[level]}</span>
    </div>
  );
}

const meta = {
  title: "Primitives/Slider",
  component: Slider,
  args: { defaultValue: [40], thumbLabel: "Size", disabled: false, notched: false },
  // On a surface, as in a panel: the notches are cut in its colour.
  decorators: [
    (Story) => (
      <div className="w-72 rounded-lg border border-dp-line bg-dp-surface p-4">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof Slider>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A 4 px track, the part up to the thumb in ink. */
export const Default: Story = {};

/** At the start. */
export const AtStart: Story = { args: { defaultValue: [0] } };

/** At the end: the thumb stays inside the track. */
export const AtEnd: Story = { args: { defaultValue: [100] } };

/** A few levels, the track cut at each stop (`notched`). */
export const Notched: Story = { render: (args) => <Levels {...args} defaultValue={[2]} /> };

/** A value shown but not chosen (`thumbClassName`). */
export const NotChosen: Story = { render: (args) => <Levels {...args} defaultValue={[1]} thumbClassName="border-dashed border-dp-text-3" /> };

/** The keyboard on the thumb: the accent ring. */
export const Focused: Story = {
  play: async ({ canvasElement }) => {
    canvasElement.querySelector<HTMLElement>('[role="slider"]')?.focus();
  },
};

/** Disabled: half opacity. */
export const Disabled: Story = { args: { disabled: true } };
