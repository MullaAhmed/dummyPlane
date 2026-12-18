import type { Meta, StoryObj } from "@storybook/react-vite";
import { program } from "@sb/fixtures/nodes-program";

const meta = {
  title: "Outputs/CodeBlock",
  parameters: { docs: { story: { height: "300px" } } },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** Highlighted in the palette's colours. */
export const TypeScript: Story = program(`root = Stack([CodeBlock("ts", "export function redirectAfterSignIn(from: string | null) {\\n  // keep the query\\n  return from?.startsWith(\\"/\\") ? from : \\"/\\";\\n}")])`);
/** `+` and `-` lines on their tints. */
export const Diff: Story = program(`root = Stack([CodeBlock("diff", "@@ -1,4 +1,4 @@\\n-  return \\"/\\";\\n+  return from ?? \\"/\\";\\n }")])`);
/** A command: its `$` quiet. */
export const Shell: Story = program(`root = Stack([CodeBlock("sh", "$ pnpm test\\n409 passed, 3 failed")])`);
/** A long line scrolls in its own room. */
export const LongLine: Story = program(`root = Stack([CodeBlock("json", "{\\"name\\": \\"example-project\\", \\"description\\": \\"A very long line that does not fit the width of the output node and scrolls sideways\\"}")])`);
