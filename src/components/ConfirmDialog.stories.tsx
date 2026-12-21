import type { Meta, StoryObj } from "@storybook/react-vite";
import { LONG_TEXT, withFixtures } from "@sb/fixtures";
import { Button } from "@/components/ui/button";
import { confirmAction, type ConfirmRequest } from "./confirm";
import { ConfirmDialog } from "./ConfirmDialog";

/** The dialog shows what `confirmAction` asks: each story asks it before it renders. */
const asked = (request: ConfirmRequest) => withFixtures({ apply: () => void confirmAction(request) });

const RESUME: ConfirmRequest = {
  title: "Resume 3 agents?",
  description: "Hulk, Thor and Wanda start again where they stopped.",
  confirm: "Resume",
  cancel: "Cancel",
};

const meta = {
  title: "Primitives/ConfirmDialog",
  component: ConfirmDialog,
  parameters: { docs: { story: { height: "420px" } } },
} satisfies Meta<typeof ConfirmDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A yes-or-no question: Cancel first, the answer in the accent. */
export const Question: Story = { parameters: asked(RESUME) };

/** An action that erases or stops something: its button is in the danger tone. */
export const Destructive: Story = {
  parameters: asked({
    title: "Delete the board?",
    description: "Its 12 cards go with it. The GitHub issues they are linked to stay open.",
    confirm: "Delete board",
    cancel: "Cancel",
    destructive: true,
  }),
};

/** A title and a sentence far too long: they wrap, the buttons stay in reach. */
export const LongText: Story = {
  parameters: asked({ title: LONG_TEXT, description: `${LONG_TEXT}. ${LONG_TEXT}.`, confirm: "Delete everything in example-project", cancel: "Keep it", destructive: true }),
};

/** Nothing asked: nothing shows until a press asks. */
export const Closed: Story = {
  render: () => (
    <>
      <Button variant="outline" onClick={() => void confirmAction(RESUME)}>
        Ask
      </Button>
      <ConfirmDialog />
    </>
  ),
};
