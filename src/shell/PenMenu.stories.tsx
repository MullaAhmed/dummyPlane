import type { Meta, StoryObj } from "@storybook/react-vite";
import { screen, userEvent, within } from "storybook/test";
import { withFixtures } from "@sb/fixtures";
import { stubCanvasApi } from "@sb/fixtures/shell";
import { PEN_COLORS } from "@/theme/penColors";
import { PenMenu } from "./PenMenu";

const pen = (color: string, width: number) => withFixtures({ apply: () => stubCanvasApi([], { currentItemStrokeColor: color, currentItemStrokeWidth: width }) });

const meta = {
  title: "Shell/PenMenu",
  component: PenMenu,
  args: { active: false },
  render: (args) => (
    <div className="w-max pt-24">
      <PenMenu {...args} />
    </div>
  ),
  parameters: { docs: { story: { height: "320px" } }, ...pen(PEN_COLORS[0].scene, 2) },
} satisfies Meta<typeof PenMenu>;

export default meta;
type Story = StoryObj<typeof meta>;

const openMenu: Story["play"] = async ({ canvasElement }) => {
  await userEvent.click(within(canvasElement).getByRole("button"));
  await screen.findByRole("dialog");
};

/** The rail's button, at rest. */
export const Closed: Story = {};
/** The pen in force. */
export const Active: Story = { args: { active: true } };
/** Its colours and widths, the first colour and width 2 chosen. */
export const Open: Story = { args: { active: true }, play: openMenu };
/** Another colour and the widest stroke. */
export const OpenWideColour: Story = { args: { active: true }, parameters: pen(PEN_COLORS[2].scene, 8), play: openMenu };
