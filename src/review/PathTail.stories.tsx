import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { CutHint, PathTail } from "./PathTail";

const meta = {
  title: "Review/PathTail",
  component: PathTail,
  args: { path: "D:/Projects/example-project/src/features/sign-in/components/SignInForm.tsx" },
  render: (args) => (
    <div className="flex w-64 font-mono text-xs text-dp-text">
      <PathTail {...args} />
    </div>
  ),
} satisfies Meta<typeof PathTail>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Cut from its start: the file's name stays. */
export const Cut: Story = {};
/** A short path, whole. */
export const Short: Story = { args: { path: "src/app.tsx" } };
/** A leading dot stays at the start. */
export const DotFolder: Story = { args: { path: ".github/workflows/ci.yml" } };
/** The row's hint, shown when the row is cut (CutHint), on hover. */
export const WithHint: Story = {
  render: (args) => (
    <div className="h-24 w-64">
      <CutHint label={args.path}>
        <button type="button" className="flex w-full font-mono text-xs text-dp-text">
          <PathTail {...args} />
        </button>
      </CutHint>
    </div>
  ),
  play: async ({ canvasElement }) => {
    await userEvent.hover(within(canvasElement).getByRole("button"));
  },
};
