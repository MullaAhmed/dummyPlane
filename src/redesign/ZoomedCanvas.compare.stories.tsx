import type { Meta, StoryObj } from "@storybook/react-vite";
import { Compare, hasMockups } from "@sb/blocks/Compare";
import { describeRedesign, MOCKUP_ARG_TYPES, MOCKUP_ARGS, Stacked, type MockupSet } from "@sb/fixtures/redesign";

const meta: Meta<{ mockups: MockupSet }> = {
  title: "Redesign/ZoomedCanvas",
  args: MOCKUP_ARGS,
  argTypes: MOCKUP_ARG_TYPES,
};

export default meta;
type Story = StoryObj<typeof meta>;

/** Today's render of the canvas at 35 %, a picture, beside the mock-up: a whole canvas, not a component alone. */
export const AtThirtyFivePercent: Story = {
  render: ({ mockups }) => (
    <Stacked>
      <div className="p-6">
        <Compare mockup={`${mockups}/03-zoomed-out.png`} today="Today (a picture of the app)">
          {hasMockups("before") ? (
            <img src="./redesign/before/03-zoomed-out.png" alt="Today: the canvas at 35 %" className="block h-auto max-w-full rounded-lg" />
          ) : (
            <p className="m-0 max-w-80 rounded-lg border border-dashed border-dp-line p-4 text-xs text-dp-text-2">No before/ folder here: today's picture is not shown.</p>
          )}
        </Compare>
      </div>
    </Stacked>
  ),
  parameters: {
    pad: 0,
    docs: {
      ...describeRedesign(
        "FounderOS 2.2 zoom levels: the body becomes a status card.",
        [
          "Each terminal becomes a card: big mark, name, CLI, task, then the question, the error or the last line",
          "RAM and times in mono; over 4 GB a triangle and words",
          "Waiting and failed cards get a coloured edge",
          "Below 20%: mark and name only (inset) with a legend",
          "Group headers keep today's words",
        ],
        [
          "The left side is a picture, not a live component: the zoomed-out canvas cannot render alone.",
          "The mock-up keeps the 2x3 grid of the render, not the group tree layout.",
        ],
      ),
      story: { height: "1340px" },
    },
  },
};
