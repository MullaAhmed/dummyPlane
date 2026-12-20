import type { Meta, StoryObj } from "@storybook/react-vite";
import { screen, userEvent, within } from "storybook/test";
import { exampleProjects, withFixtures } from "@sb/fixtures";
import { seedCanvasView, stubCanvasApi } from "@sb/fixtures/shell";
import { ToolRail } from "./ToolRail";

const using = (tool: string) =>
  withFixtures({
    projects: exampleProjects(),
    apply: () => {
      stubCanvasApi();
      seedCanvasView({ tool });
    },
  });

const meta = {
  title: "Shell/ToolRail",
  component: ToolRail,
  // The rail floats at the left edge of the canvas, centred on its height.
  render: () => (
    <div className="relative h-[560px] w-full">
      <ToolRail />
    </div>
  ),
  parameters: { pad: 0, docs: { story: { height: "560px" } }, ...using("selection") },
} satisfies Meta<typeof ToolRail>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The selection tool in force. */
export const Selection: Story = {};
/** Over a picture: the capsule is a frosted pane. */
export const OverPicture: Story = { globals: { ground: "aurora" } };
/** The hand. */
export const Hand: Story = { parameters: using("hand") };
/** A shape in force: the Shapes button is lit. */
export const Shape: Story = { parameters: using("diamond") };
/** The pen in force. */
export const Pen: Story = { parameters: using("freedraw") };
/** Text, the eraser and the image tool light their own buttons. */
export const Text: Story = { parameters: using("text") };

/** A button's hint opens to the right. */
export const Hint: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.hover(within(canvasElement).getByRole("button", { name: "Fit the view" }));
    await screen.findByRole("tooltip");
  },
};
