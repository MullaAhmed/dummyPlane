import type { Meta, StoryObj } from "@storybook/react-vite";
import { CodeView } from "./CodeView";

const TS = `export function redirectAfterSignIn(from: string | null): string {
  // Only a path of this site is followed.
  return from?.startsWith("/") ? from : "/";
}`;

const meta = {
  title: "Outputs/CodeView",
  component: CodeView,
  args: { code: TS, language: "ts" },
  render: (args) => (
    <div className="w-[528px]">
      <CodeView {...args} />
    </div>
  ),
  parameters: { docs: { story: { height: "220px" } } },
} satisfies Meta<typeof CodeView>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Highlighted by the Code Studio's parsers, in the palette's colours; a copy button. */
export const TypeScript: Story = {};
/** A diff. */
export const Diff: Story = { args: { language: "diff", code: "@@ -1 +1 @@\n-return \"/\";\n+return from ?? \"/\";" } };
/** Commands: the `$` is quiet. */
export const Shell: Story = { args: { language: "sh", code: "$ pnpm test\n409 passed" } };
/** A language the Studio does not know: plain. */
export const Unknown: Story = { args: { language: "cobol", code: "IDENTIFICATION DIVISION." } };
/** Empty. */
export const Empty: Story = { args: { code: "", language: "" } };
