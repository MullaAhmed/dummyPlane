import type { Meta, StoryObj } from "@storybook/react-vite";
import { toast } from "sonner";
import { LONG_TEXT } from "@sb/fixtures";
import { Button } from "./button";
import { TOAST_ASKS, TOAST_TONES, Toaster } from "./sonner";

/*
 * The toasts stand in the app's one toaster (shell/AppToaster.tsx), which every story has from the decorator: a story
 * only raises them. Each stays (`duration: Infinity`) so there is something to look at.
 */

const meta = {
  title: "Primitives/Toaster",
  component: Toaster,
  // Sonner's list is not a store: the story's toasts go when it is left, or they stand over the next one.
  beforeEach: () => () => void toast.dismiss(),
  parameters: { docs: { story: { height: "480px" } } },
} satisfies Meta<typeof Toaster>;

export default meta;
type Story = StoryObj<typeof meta>;

const STAYS = { duration: Infinity } as const;

/**
 * Raises a story's toasts once it is on screen, over none: sonner keeps its own list, which no store reset empties. The
 * story itself draws only a button that raises them again.
 */
function raising(show: () => void): Story {
  return {
    render: () => (
      <Button variant="outline" onClick={show}>
        Raise again
      </Button>
    ),
    play: async () => {
      toast.dismiss();
      // The toaster hears only what comes after it mounted.
      await new Promise((resolve) => setTimeout(resolve, 50));
      show();
    },
  };
}

/** Success: the check, in the ok green. */
export const Success: Story = {
  ...raising(() => toast.success("Board saved", { ...STAYS, id: "sb-success", description: "12 cards in example-project." })),
};

/** Info: news that asks nothing. */
export const Info: Story = {
  ...raising(() => toast.info("Thor finished", { ...STAYS, id: "sb-info", description: "All tests pass." })),
};

/** Warning. */
export const Warning: Story = {
  ...raising(() => toast.warning("Memory is nearly full", { ...STAYS, id: "sb-warning", description: "Close a terminal you no longer need." })),
};

/** Error: the octagon in the danger red; a screen reader says it at once. */
export const Failure: Story = {
  name: "Error",
  ...raising(() => toast.error("The note could not be saved", { ...STAYS, id: "sb-error", description: "Check that the folder can be written.", closeButton: true })),
};

/** Loading: the spinner, still under reduced motion. */
export const Loading: Story = {
  ...raising(() => toast.loading("Installing the plugin", { ...STAYS, id: "sb-loading" })),
};

/** An action and a cancel, as quiet words. */
export const WithActions: Story = {
  ...raising(() =>
    toast.success("Card moved to Done", {
      ...STAYS,
      id: "sb-actions",
      description: "Fix the login redirect.",
      action: { label: "Undo", onClick: () => {} },
      cancel: { label: "Show", onClick: () => {} },
    }),
  ),
};

/** A toast that waits for the person: the waiting edge, and its place kept when room runs out. */
export const Asks: Story = {
  ...raising(() =>
    toast("Wanda asks to land the work", {
      ...STAYS,
      id: "sb-asks",
      description: "3 commits onto main.",
      icon: <span className={TOAST_TONES.question}>?</span>,
      classNames: { toast: TOAST_ASKS },
      action: { label: "Land", onClick: () => {} },
      cancel: { label: "Not yet", onClick: () => {} },
    }),
  ),
};

/** A title and a line far too long: two lines of title, three of the line, then cut. */
export const LongText: Story = {
  ...raising(() => toast.info(LONG_TEXT, { ...STAYS, id: "sb-long", description: `${LONG_TEXT}. ${LONG_TEXT}.`, closeButton: true })),
};

/** Four at once, the most that stand: stacked open, each read whole. */
export const Stacked: Story = {
  ...raising(() => {
    toast.success("Board saved", { ...STAYS, id: "sb-stack-1" });
    toast.info("Thor finished", { ...STAYS, id: "sb-stack-2", description: "All tests pass." });
    toast.warning("Memory is nearly full", { ...STAYS, id: "sb-stack-3" });
    toast.error("The note could not be saved", { ...STAYS, id: "sb-stack-4", closeButton: true });
  }),
};
