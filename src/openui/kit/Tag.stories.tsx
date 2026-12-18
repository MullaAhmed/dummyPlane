import type { Meta, StoryObj } from "@storybook/react-vite";
import { program } from "@sb/fixtures/nodes-program";

const meta = {
  title: "Outputs/Tag",
  parameters: { docs: { story: { height: "140px" } } },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** A status is a Tag, its variant the tone. */
export const Variants: Story = program(`root = Stack([Tag("Neutral", "neutral"), Tag("Info", "info"), Tag("Passed", "success"), Tag("Slow", "warning"), Tag("Failed", "danger")], "row", "s", null, null, true)`);
/** Small, medium, large. */
export const Sizes: Story = program(`root = Stack([Tag("Small", "info", null, "sm"), Tag("Medium", "info", null, "md"), Tag("Large", "info", null, "lg")], "row", "s", "center")`);
/** With a lucide icon. */
export const WithIcon: Story = program(`root = Stack([Tag("Passed", "success", Icon("check")), Tag("Failed", "danger", Icon("x"))], "row", "s")`);
/** A long word. */
export const LongText: Story = program(`root = Stack([Tag("Needs a decision from you before it can go on", "warning")])`, 260);
