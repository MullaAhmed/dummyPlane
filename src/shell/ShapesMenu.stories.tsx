import type { Meta, StoryObj } from "@storybook/react-vite";
import { screen, userEvent, within } from "storybook/test";
import { ShapesMenu } from "./ShapesMenu";

const meta = {
  title: "Shell/ShapesMenu",
  component: ShapesMenu,
  args: { active: false, current: "selection", onPick: () => {} },
  render: (args) => (
    <div className="w-max pt-24">
      <ShapesMenu {...args} />
    </div>
  ),
  parameters: { docs: { story: { height: "320px" } } },
} satisfies Meta<typeof ShapesMenu>;

export default meta;
type Story = StoryObj<typeof meta>;

const openMenu: Story["play"] = async ({ canvasElement }) => {
  await userEvent.click(within(canvasElement).getByRole("button"));
  await screen.findByRole("dialog");
};

/** The rail's button, at rest. */
export const Closed: Story = {};
/** A shape in force: the button is lit. */
export const Active: Story = { args: { active: true, current: "ellipse" } };
/** The six shapes. */
export const Open: Story = { play: openMenu };
/** Open with the current tool marked. */
export const OpenOnArrow: Story = { args: { active: true, current: "arrow" }, play: openMenu };
