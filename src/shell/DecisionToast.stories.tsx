import type { Meta, StoryObj } from "@storybook/react-vite";
import { LONG_TEXT } from "@sb/fixtures";
import { QuestionCard } from "./DecisionToast";

const answer = () => {};

const meta = {
  title: "Shell/DecisionToast",
  component: QuestionCard,
  args: {
    title: "Land the sign-in mission?",
    description: "Its 3 commits go onto main; the worktree stays",
    action: { label: "Land", onClick: answer },
    cancel: { label: "Not now", onClick: answer },
  },
  // The card outside the stack: the toaster gives it its width (`--width`).
  render: (args) => (
    <div style={{ ["--width" as string]: "336px" }}>
      <QuestionCard {...args} />
    </div>
  ),
} satisfies Meta<typeof QuestionCard>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A title, what the answer does, and the two answers: the one that acts first. */
export const Default: Story = {};

/** A title alone. */
export const NoDescription: Story = { args: { title: "Clean up the leftovers of past missions?", description: undefined, action: { label: "Clean up", onClick: answer } } };

/** A long title is cut at two lines; the description wraps. */
export const LongText: Story = { args: { title: LONG_TEXT, description: LONG_TEXT } };
