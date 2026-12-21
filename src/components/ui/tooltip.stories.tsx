import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent } from "storybook/test";
import { LONG_TEXT } from "@sb/fixtures";
import { Button } from "./button";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";

const SIDES = ["top", "right", "bottom", "left"] as const;

/** A button and its hint; `open` holds the hint up. */
function Hinted({ side, open, words = "Stop the terminal" }: { side?: (typeof SIDES)[number]; open?: boolean; words?: string }) {
  return (
    <Tooltip open={open}>
      <TooltipTrigger asChild>
        <Button variant="outline">{side ?? "Stop"}</Button>
      </TooltipTrigger>
      <TooltipContent side={side} sideOffset={8}>
        {words}
      </TooltipContent>
    </Tooltip>
  );
}

const meta = {
  title: "Primitives/Tooltip",
  component: Tooltip,
} satisfies Meta<typeof Tooltip>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Shut: hover the button. */
export const Closed: Story = {
  render: () => (
    <div className="p-16">
      <Hinted />
    </div>
  ),
};

/** Open: the hint in the ink's colour, with its arrow. */
export const Open: Story = {
  render: () => (
    <div className="p-16">
      <Hinted open />
    </div>
  ),
};

/** The four sides. */
export const Sides: Story = {
  render: () => (
    <div className="grid w-max grid-cols-2 gap-x-48 gap-y-20 px-40 py-16">
      {SIDES.map((side) => (
        <Hinted key={side} side={side} open />
      ))}
    </div>
  ),
};

/** A hint far too long wraps at 20rem. */
export const LongText: Story = {
  render: () => (
    <div className="px-32 pt-40">
      <Hinted open words={LONG_TEXT} />
    </div>
  ),
};

/** With a key beside the words. */
export const WithShortcut: Story = {
  render: () => (
    <div className="p-16">
      <Tooltip open>
        <TooltipTrigger asChild>
          <Button variant="outline">Palette</Button>
        </TooltipTrigger>
        <TooltipContent sideOffset={8}>
          Command palette
          <kbd data-slot="kbd" className="border border-background/30 px-1 font-mono">
            Ctrl+K
          </kbd>
        </TooltipContent>
      </Tooltip>
    </div>
  ),
};

/** Tab onto the button: the keyboard opens the hint too. */
export const KeyboardFocus: Story = {
  render: () => (
    <div className="p-16">
      <Hinted />
    </div>
  ),
  play: async () => {
    await userEvent.tab();
  },
};
