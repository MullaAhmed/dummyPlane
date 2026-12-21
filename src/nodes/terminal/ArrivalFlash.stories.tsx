import type { Meta, StoryObj } from "@storybook/react-vite";
import { withFixtures } from "@sb/fixtures";
import { arrivalStore, signalArrival } from "@/canvas/arrivalSignal";
import { Button } from "@/components/ui/button";
import { ArrivalFlash } from "./ArrivalFlash";

const meta = {
  title: "Nodes/Terminal/ArrivalFlash",
  component: ArrivalFlash,
  args: { nodeId: "af" },
  parameters: { docs: { story: { height: "200px" } } },
  render: (args) => (
    <div className="flex flex-col items-start gap-3">
      <div className="relative h-28 w-96 rounded-xl border border-dp-line bg-dp-terminal">
        <ArrivalFlash {...args} />
      </div>
      <Button size="sm" variant="outline" onClick={() => signalArrival(args.nodeId)}>
        Arrive again
      </Button>
    </div>
  ),
} satisfies Meta<typeof ArrivalFlash>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The ring as Ctrl+Tab lands on a terminal; press the button to replay it (it lasts 300 ms). */
export const Replay: Story = {};
/** The ring held, as at its start (the story stops the fade). */
export const Held: Story = {
  parameters: withFixtures({ apply: () => arrivalStore.setState({ nodeId: "af", seq: 1 }) }),
  render: (args) => (
    <div className="relative h-28 w-96 rounded-xl border border-dp-line bg-dp-terminal [&>[data-arrival]]:animate-none!">
      <ArrivalFlash {...args} />
    </div>
  ),
};
