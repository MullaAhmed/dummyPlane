import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { LONG_TEXT } from "@sb/fixtures";
import { exampleSession } from "@sb/fixtures/canvasStudio";
import { Button } from "@/components/ui/button";
import { AccentButton } from "@/shell/buttons";
import { DecisionBar, DiskBanner } from "./parts";

const answers = (
  <>
    <Button variant="ghost" size="sm">
      Cancel
    </Button>
    <Button variant="destructive" size="sm">
      Discard
    </Button>
    <AccentButton size="sm">Save</AccentButton>
  </>
);

const meta = {
  title: "Studio/DecisionBar",
  component: DecisionBar,
  args: { question: "session.ts has unsaved changes.", children: answers },
  render: (args) => (
    <div className="max-w-2xl">
      <DecisionBar {...args} />
    </div>
  ),
} satisfies Meta<typeof DecisionBar>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A decision about an open file: the question, then its answers. */
export const Unsaved: Story = {};
/** A long question wraps. */
export const LongQuestion: Story = { args: { question: LONG_TEXT } };

const TEXT = "export function signIn() {\n  return redirect(\"/\");\n}\n";
const draft = "export function signIn() {\n  return redirect(next ?? \"/\");\n}\n";

const banner = (gone: boolean) => () => (
  <div className="max-w-2xl">
    <DiskBanner session={exampleSession({ path: "src/auth/session.ts", text: TEXT, draft })} disk={{ version: gone ? null : "2" }} />
  </div>
);

/** The disk changed under unsaved edits. */
export const ChangedOnDisk: Story = { render: banner(false) };
/** Compare pressed: the disk's lines against mine. */
export const Comparing: Story = {
  render: () => (
    <div className="max-w-2xl">
      <DiskBanner session={exampleSession({ path: "src/auth/session.ts", text: TEXT, draft })} disk={{ version: "2" }} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole("button", { name: /compare/i }));
  },
};
/** The file was deleted on disk. */
export const DeletedOnDisk: Story = { render: banner(true) };
