import type { Meta, StoryObj } from "@storybook/react-vite";
import { MoreHorizontal, Pencil, Plus, RefreshCw, Trash2, Users, X } from "lucide-react";
import { userEvent, within } from "storybook/test";
import { AccentButton, Hint, HintedButton, IconButton, QuietButton, ToolButton } from "./buttons";

const meta = {
  title: "Shell/Buttons",
  component: ToolButton,
  args: { label: "Add to canvas" },
  parameters: { docs: { story: { height: "140px" } } },
} satisfies Meta<typeof ToolButton>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A rail button, round, in its capsule: at rest, a tool in force (`active`, a pressed toggle, a filled circle), disabled. */
export const Tool: Story = {
  render: () => (
    <div className="dp-glass flex w-max gap-0.5 rounded-full p-1">
      <ToolButton label="Select (V)">
        <Plus />
      </ToolButton>
      <ToolButton toggle active label="Agents">
        <Users />
      </ToolButton>
      <ToolButton label="Memory" disabled>
        <Pencil />
      </ToolButton>
    </div>
  ),
};

/** A panel's small icon button, in its states. */
export const Icon: Story = {
  render: () => (
    <div className="flex gap-1">
      <IconButton label="Rename">
        <Pencil />
      </IconButton>
      <IconButton label="Refresh">
        <RefreshCw />
      </IconButton>
      <IconButton label="More">
        <MoreHorizontal />
      </IconButton>
      <IconButton label="Delete" disabled hint="The project's only canvas">
        <Trash2 />
      </IconButton>
    </div>
  ),
};

/** A dialog's two answers: the quiet way out, then the accent. */
export const DialogActions: Story = {
  render: () => (
    <div className="flex items-center gap-2">
      <QuietButton>Cancel</QuietButton>
      <AccentButton size="lg">
        <Plus /> Install and restart
      </AccentButton>
      <AccentButton size="sm">Land</AccentButton>
      <AccentButton size="lg" disabled>
        Downloading… 42%
      </AccentButton>
    </div>
  ),
};

/** The hint under the pointer, on a button of the rail (it opens to the right). */
export const HintShown: Story = {
  render: () => (
    <div className="p-2">
      <ToolButton label="Fit the view">
        <X />
      </ToolButton>
    </div>
  ),
  play: async ({ canvasElement }) => {
    await userEvent.hover(within(canvasElement).getByRole("button"));
    await within(document.body).findByRole("tooltip");
  },
};

/** `HintedButton` and `Hint` take any content: two lines, a path. */
export const RichHint: Story = {
  render: () => (
    <div className="flex gap-3 pt-2">
      <HintedButton
        variant="outline"
        hint={
          <span className="flex flex-col">
            <span>main</span>
            <span className="font-mono text-background/85">D:/Projects/example-project</span>
          </span>
        }
      >
        Hover me
      </HintedButton>
      <Hint label="On a plain element too" side="right">
        <span tabIndex={0} className="self-center text-xs text-dp-text-2">
          and me
        </span>
      </Hint>
    </div>
  ),
  play: async ({ canvasElement }) => {
    await userEvent.hover(within(canvasElement).getByRole("button"));
    await within(document.body).findByRole("tooltip");
  },
};
