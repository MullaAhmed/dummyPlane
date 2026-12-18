import type { Meta, StoryObj } from "@storybook/react-vite";
import { program } from "@sb/fixtures/nodes-program";

const meta = {
  title: "Outputs/TagBlock",
  parameters: { docs: { story: { height: "200px" } } },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** A row of plain labels. */
export const Labels: Story = program(`root = Stack([TagBlock(["auth", "session", "cookie", "redirect"])])`);
/** Each size. */
export const Sizes: Story = program(`root = Stack([TagBlock(["small", "tags"], "sm"), TagBlock(["medium", "tags"], "md"), TagBlock(["large", "tags"], "lg")])`);
/** Many labels wrap. */
export const Many: Story = program(`root = Stack([TagBlock(["sign-in", "sign-out", "sessions", "cookies", "redirect", "errors", "limits", "audit", "docs", "tests", "lint", "build"])])`, 300);
