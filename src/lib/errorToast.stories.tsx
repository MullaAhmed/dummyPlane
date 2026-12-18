import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { toast } from "sonner";
import { LONG_TEXT } from "@sb/fixtures";
import { Button } from "@/components/ui/button";
import { toastError, type ErrorToastOptions } from "./errorToast";

/*
 * `toastError`: the app's one error toast (docs/design-system.md, Alerts). It draws in the app's toaster, which every
 * story has from the decorator, and stays until it is closed.
 */

const ERROR = new Error("Error: Access is denied. (os error 5)\n    at write (memory.rs:12)");

/** Raises the toast once the story is on screen; the story draws a button that raises it again. */
function ErrorToast({ title, options }: { title: string; options?: ErrorToastOptions }) {
  return (
    <Button variant="outline" onClick={() => toastError(title, options)}>
      Raise the error
    </Button>
  );
}

const meta = {
  title: "Primitives/ErrorToast",
  component: ErrorToast,
  // Sonner's list is not a store: the story's toasts go when it is left, or they stand over the next one.
  beforeEach: () => () => void toast.dismiss(),
  args: { title: "The note could not be saved" },
  parameters: { docs: { story: { height: "420px" } } },
  play: async ({ canvasElement }) => {
    toast.dismiss();
    // The toaster hears only what comes after it mounted.
    await new Promise((resolve) => setTimeout(resolve, 50));
    await userEvent.click(within(canvasElement).getByRole("button", { name: "Raise the error" }));
  },
} satisfies Meta<typeof ErrorToast>;

export default meta;
type Story = StoryObj<typeof meta>;

/** What failed, in the app's words. */
export const TitleOnly: Story = {};

/** With the error's first line, without its class name, OS code or stack. */
export const WithDetail: Story = { args: { options: { error: ERROR } } };

/** With what the user can do now. */
export const WithNextStep: Story = { args: { options: { next: "Check that the folder can be written." } } };

/** Both: the next step shows, the detail waits behind "Details". */
export const DetailFolded: Story = { args: { options: { next: "Check that the folder can be written.", error: ERROR } } };

/** "Details" pressed: the detail under the next step, the toast still there. */
export const DetailOpen: Story = {
  args: { options: { next: "Check that the folder can be written.", error: ERROR } },
  play: async (context) => {
    await meta.play(context);
    await userEvent.click(await within(document.body).findByRole("button", { name: "Details" }));
  },
};

/** An action of its own takes the place of "Details", so the detail shows at once. */
export const WithAction: Story = { args: { options: { next: "Try once more.", error: ERROR, action: { label: "Retry", onClick: () => {} } } } };

/** A title and an error far too long: the title stops at two lines, the detail is cut. */
export const LongText: Story = { args: { title: LONG_TEXT, options: { error: `${LONG_TEXT}. ${LONG_TEXT}.` } } };
