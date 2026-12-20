import type { Meta, StoryObj } from "@storybook/react-vite";
import { withFixtures } from "@sb/fixtures";
import { EXAMPLE_FRAMES, frame, seedFrames, seedView } from "@sb/fixtures/canvasScene";
import { GroupBackdrops } from "./GroupBackdrops";

const world = (frames = EXAMPLE_FRAMES, zoom = 1) =>
  withFixtures({
    apply: () => {
      seedView({ zoom });
      seedFrames(frames);
    },
  });

const meta = {
  title: "Canvas/GroupBackdrops",
  component: GroupBackdrops,
  render: () => (
    <div className="relative h-96 w-full">
      <GroupBackdrops />
    </div>
  ),
  parameters: { pad: 0, docs: { story: { height: "384px" } }, ...world() },
} satisfies Meta<typeof GroupBackdrops>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Two groups, each tinted by its role. */
export const Groups: Story = {};
/** A plain frame: sober grey. */
export const PlainFrame: Story = { parameters: world([frame("f", "Frame", 80, 80, 480, 240, [], { group: null })]) };
/** Over a picture: a group's body is lightly frosted, so it reads as one place. */
export const OverPicture: Story = { globals: { ground: "aurora" } };
/** A group of groups is never frosted: its groups' frost stands on the picture, no two stack. */
export const NestedOverPicture: Story = {
  globals: { ground: "aurora" },
  parameters: world([
    frame("g-nest", "Release", 30, 40, 930, 320, [], { nest: true }),
    { ...EXAMPLE_FRAMES[0]!, nestOf: "g-nest" },
    { ...EXAMPLE_FRAMES[1]!, nestOf: "g-nest" },
  ]),
};
/** Zoomed out. */
export const ZoomedOut: Story = { parameters: world(EXAMPLE_FRAMES, 0.5) };
/** A folded group draws no outline. */
export const Folded: Story = { parameters: world([{ ...EXAMPLE_FRAMES[0]!, group: { role: "backend", pantheon: "marvel", folded: true } }, EXAMPLE_FRAMES[1]!]) };
