import type { Meta, StoryObj } from "@storybook/react-vite";
import { exampleProjects, withFixtures } from "@sb/fixtures";
import { exampleLoops, seedLoops } from "@sb/fixtures/canvasLoops";
import { LoopsIndicator } from "./LoopsIndicator";

const world = (running: string[]) => withFixtures({ projects: exampleProjects(), apply: () => seedLoops(exampleLoops(), running) });

const meta = {
  title: "Loops/LoopsIndicator",
  component: LoopsIndicator,
  render: () => (
    <div className="relative h-40 [&>div]:absolute! [&>div]:bottom-2! [&>div]:left-2!">
      <LoopsIndicator />
    </div>
  ),
  parameters: world(["l1"]),
} satisfies Meta<typeof LoopsIndicator>;

export default meta;
type Story = StoryObj<typeof meta>;

/** One loop running: its runs, and Stop all. */
export const OneRunning: Story = {};
/** Two. */
export const Several: Story = { parameters: world(["l1", "l2"]) };
/** None running: nothing drawn. */
export const Off: Story = { parameters: world([]) };
