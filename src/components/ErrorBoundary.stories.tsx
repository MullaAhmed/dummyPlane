import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { userEvent, within } from "storybook/test";
import { Button } from "@/components/ui/button";
import { ErrorBoundary, QuietBoundary } from "./ErrorBoundary";
import { InlineProblem } from "./InlineProblem";

/** A part that throws while rendering, as a broken panel would. The boundary logs it (`[ui] …`): expected here. */
function Broken(): never {
  throw new Error("Cannot read properties of undefined (reading 'cards')");
}

const Part = () => <p className="text-(length:--text-ui) text-dp-text">The board's cards draw here.</p>;

/** The part breaks on a press, then draws again once tried again. */
function Breakable() {
  const [broken, setBroken] = useState(false);
  return broken ? (
    <Broken />
  ) : (
    <div className="flex items-center gap-3">
      <Part />
      <Button variant="outline" size="sm" onClick={() => setBroken(true)}>
        Break it
      </Button>
    </div>
  );
}

const Panel = ({ children }: { children: React.ReactNode }) => <div className="flex min-h-40 w-[26rem] flex-col rounded-lg border border-dp-line bg-dp-surface p-3">{children}</div>;

const meta = {
  title: "Primitives/ErrorBoundary",
  component: ErrorBoundary,
  args: {
    scope: "board",
    children: <Part />,
    fallback: (error: Error, retry: () => void) => <InlineProblem title="The board could not be drawn" error={error} action={{ label: "Try again", onClick: retry }} />,
  },
  render: (args) => (
    <Panel>
      <ErrorBoundary {...args} />
    </Panel>
  ),
} satisfies Meta<typeof ErrorBoundary>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Nothing failed: its children, and no look of its own. */
export const Healthy: Story = {};

/** A part threw: its fallback stands in its place, here the app's InlineProblem with a way to try again. */
export const Failed: Story = { args: { children: <Broken /> } };

/** Press "Break it", then "Try again": the part draws again. */
export const Retry: Story = {
  args: { children: <Breakable /> },
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole("button", { name: "Break it" }));
  },
};

/** `QuietBoundary`: a part that shows nothing once it failed (a dialog, a meter). Its neighbours stay. */
export const Quiet: Story = {
  render: () => (
    <Panel>
      <p className="text-(length:--text-ui) text-dp-text-2">Above the failed part.</p>
      <QuietBoundary scope="meter" useResetKey={() => 0}>
        <Broken />
      </QuietBoundary>
      <p className="text-(length:--text-ui) text-dp-text-2">Below it: the failed part left no gap and no words.</p>
    </Panel>
  ),
};
