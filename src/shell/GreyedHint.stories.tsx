import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { Button } from "@/components/ui/button";
import { GreyedHint } from "./GreyedHint";

const meta = {
  title: "Shell/GreyedHint",
  component: GreyedHint,
  args: {
    label: "Open a project first",
    side: "bottom",
    className: "w-max",
    children: (
      <Button variant="outline" disabled>
        Launch
      </Button>
    ),
  },
  parameters: { docs: { story: { height: "120px" } } },
} satisfies Meta<typeof GreyedHint>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A greyed control: hover its wrapper to read why. */
export const Greyed: Story = {};

/** Under the pointer: why it is greyed. */
export const Hovered: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.hover(within(canvasElement).getByRole("button").parentElement!);
    await within(document.body).findByRole("tooltip");
  },
};

/** No reason: the control stands alone, without a wrapper. */
export const NoLabel: Story = {
  args: {
    label: null,
    children: <Button variant="outline">Launch</Button>,
  },
};
