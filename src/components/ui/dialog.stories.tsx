import type { Meta, StoryObj } from "@storybook/react-vite";
import { LONG_TEXT } from "@sb/fixtures";
import { Button } from "./button";
import { Dialog, DialogBody, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "./dialog";
import { Input } from "./input";
import { Label } from "./label";

const meta = {
  title: "Primitives/Dialog",
  component: Dialog,
  parameters: { docs: { story: { height: "460px" } } },
} satisfies Meta<typeof Dialog>;

export default meta;
type Story = StoryObj<typeof meta>;

const Footer = () => (
  <DialogFooter>
    <DialogClose asChild>
      <Button variant="ghost" size="lg">
        Cancel
      </Button>
    </DialogClose>
    <Button size="lg">Save</Button>
  </DialogFooter>
);

/** Title, sentence, footer and the close button in the corner. */
export const Open: Story = {
  render: () => (
    <Dialog defaultOpen>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Rename the terminal</DialogTitle>
          <DialogDescription>The name shows in its header and in the Agents panel.</DialogDescription>
        </DialogHeader>
        <Input aria-label="Name" defaultValue="Hulk" />
        <Footer />
      </DialogContent>
    </Dialog>
  ),
};

/** Shut: a trigger opens it. */
export const Closed: Story = {
  render: () => (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline">Rename</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Rename the terminal</DialogTitle>
          <DialogDescription>The name shows in its header.</DialogDescription>
        </DialogHeader>
        <Footer />
      </DialogContent>
    </Dialog>
  ),
};

/** No close button (`showCloseButton={false}`): the footer is the way out. */
export const WithoutCloseButton: Story = {
  render: () => (
    <Dialog defaultOpen>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Close the group?</DialogTitle>
          <DialogDescription>Its two terminals stop.</DialogDescription>
        </DialogHeader>
        <Footer />
      </DialogContent>
    </Dialog>
  ),
};

/** The footer's own Close (`DialogFooter showCloseButton`), outlined. */
export const FooterClose: Story = {
  render: () => (
    <Dialog defaultOpen>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Shortcuts</DialogTitle>
          <DialogDescription>Press ? on the canvas to open this list.</DialogDescription>
        </DialogHeader>
        <DialogFooter showCloseButton />
      </DialogContent>
    </Dialog>
  ),
};

/** Taller than the window: the body (`DialogBody`) scrolls between a header and a footer that stay. */
export const TallBody: Story = {
  render: () => (
    <Dialog defaultOpen>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Environment</DialogTitle>
          <DialogDescription>One field per variable.</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <div className="grid gap-3">
            {Array.from({ length: 14 }, (_, i) => (
              <div key={i} className="grid gap-1.5">
                <Label htmlFor={`sb-var-${i}`}>Variable {i + 1}</Label>
                <Input id={`sb-var-${i}`} placeholder="Value" />
              </div>
            ))}
          </div>
        </DialogBody>
        <Footer />
      </DialogContent>
    </Dialog>
  ),
};

/** A title far too long wraps before the close button, never under it. */
export const LongText: Story = {
  render: () => (
    <Dialog defaultOpen>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{LONG_TEXT}</DialogTitle>
          <DialogDescription>{`${LONG_TEXT}.`}</DialogDescription>
        </DialogHeader>
        <Footer />
      </DialogContent>
    </Dialog>
  ),
};
