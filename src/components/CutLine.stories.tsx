import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { toast } from "sonner";
import { LONG_TEXT } from "@sb/fixtures";
import { Button } from "@/components/ui/button";
import { CutLine } from "./CutLine";

const meta = {
  title: "Primitives/CutLine",
  component: CutLine,
  args: { children: LONG_TEXT },
  render: (args) => (
    <div className="ml-96 w-72 pt-10 text-(length:--text-ui) text-dp-text">
      <CutLine {...args} />
    </div>
  ),
} satisfies Meta<typeof CutLine>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A line that fits: no cut, so no hint under the pointer. */
export const Fits: Story = { args: { children: "Fix the login redirect" } };

/** Too long for its box: cut where it ends, never wrapped. */
export const Cut: Story = {};

/** The pointer on a cut line: the whole of it, in a hint to the left. */
export const Hinted: Story = {
  play: async ({ canvasElement, args }) => {
    await userEvent.hover(within(canvasElement).getByText(args.children));
  },
};

/** Where it lives: the title of a toast. */
export const InAToast: Story = {
  // Sonner's list is not a store: the story's toasts go when it is left, or they stand over the next one.
  beforeEach: () => () => void toast.dismiss(),
  render: (args) => (
    <Button variant="outline" onClick={() => toast(<CutLine>{args.children}</CutLine>, { id: "sb-cutline", duration: Infinity })}>
      Raise the toast
    </Button>
  ),
  play: async ({ canvasElement }) => {
    toast.dismiss();
    await new Promise((resolve) => setTimeout(resolve, 50));
    await userEvent.click(within(canvasElement).getByRole("button"));
  },
};
