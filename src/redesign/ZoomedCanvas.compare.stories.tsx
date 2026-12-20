import type { Meta, StoryObj } from "@storybook/react-vite";
import { Compare } from "@sb/blocks/Compare";
import { describeRedesign, Screen, Stacked } from "@sb/fixtures/redesign";

const meta: Meta = { title: "Redesign/ZoomedCanvas" };

export default meta;
type Story = StoryObj<typeof meta>;

const at = (before: string, id: string): Story => ({
  render: (_, { globals }) => (
    <Stacked>
      <div className="p-6">
        <Compare before={before} palette={globals.palette}>
          <Screen id={id} globals={globals} />
        </Compare>
      </div>
    </Stacked>
  ),
  parameters: {
    pad: 0,
    docs: {
      ...describeRedesign("A terminal too small to read becomes a card that can be read.", [
        "Below 45 % each terminal draws its mark, its name, its task, then its question, its failure or its last line",
        "A wait and a failure have a coloured edge",
        "Further out, the mark and the name alone",
        "The terminal under the card is untouched: same size, same text, its process goes on",
      ]),
      story: { height: "1340px" },
    },
  },
});

/** The canvas at 35 %. */
export const AtThirtyFivePercent: Story = at("zoom-35", "canvas-zoomlevels--thirty-five");
/** The canvas at 18 %. */
export const AtEighteenPercent: Story = at("zoom-18", "canvas-zoomlevels--eighteen");
