import type { Meta, StoryObj } from "@storybook/react-vite";
import { LONG_TEXT } from "@sb/fixtures";
import { Button } from "./button";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";

const meta = {
  title: "Primitives/Popover",
  component: Popover,
  parameters: { docs: { story: { height: "440px" } } },
} satisfies Meta<typeof Popover>;

export default meta;
type Story = StoryObj<typeof meta>;

const Body = () => (
  <div className="grid gap-1 text-(length:--text-ui)">
    <p className="font-medium">Memory</p>
    <p className="text-dp-text-2">4.7 GB across 6 terminals.</p>
  </div>
);

/** Shut: only its trigger. */
export const Closed: Story = {
  render: () => (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline">Memory</Button>
      </PopoverTrigger>
      <PopoverContent>
        <Body />
      </PopoverContent>
    </Popover>
  ),
};

/** Open, centred under its trigger. */
export const Open: Story = {
  render: () => (
    <div className="flex justify-center pt-8">
      <Popover defaultOpen>
        <PopoverTrigger asChild>
          <Button variant="outline">Memory</Button>
        </PopoverTrigger>
        <PopoverContent>
          <Body />
        </PopoverContent>
      </Popover>
    </div>
  ),
};

/** Aligned to the trigger's start, on its right side. */
export const OnTheSide: Story = {
  render: () => (
    <Popover defaultOpen>
      <PopoverTrigger asChild>
        <Button variant="outline">Memory</Button>
      </PopoverTrigger>
      <PopoverContent side="right" align="start">
        <Body />
      </PopoverContent>
    </Popover>
  ),
};

/** More than the window holds: it stays inside and scrolls. */
export const Tall: Story = {
  render: () => (
    <Popover defaultOpen>
      <PopoverTrigger asChild>
        <Button variant="outline">Agents</Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80">
        <ul className="grid gap-2 text-(length:--text-ui)">
          {Array.from({ length: 24 }, (_, i) => (
            <li key={i}>Terminal {i + 1}</li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  ),
};

/** A sentence far too long wraps in the width given. */
export const LongText: Story = {
  render: () => (
    <Popover defaultOpen>
      <PopoverTrigger asChild>
        <Button variant="outline">Task</Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 text-(length:--text-ui)">
        {LONG_TEXT}
      </PopoverContent>
    </Popover>
  ),
};
