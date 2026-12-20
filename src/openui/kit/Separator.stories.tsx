import type { Meta, StoryObj } from "@storybook/react-vite";
import { program } from "@sb/fixtures/nodes-program";

const meta = {
  title: "Outputs/Separator",
  parameters: { docs: { story: { height: "160px" } } },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** A rule between unrelated groups. */
export const Horizontal: Story = program(`root = Stack([TextContent("Above"), Separator(), TextContent("Below")])`);
/** Vertical, in a row. */
export const Vertical: Story = program(`root = Stack([TextContent("Left"), Separator("vertical"), TextContent("Right")], "row", "m", "stretch")`);
