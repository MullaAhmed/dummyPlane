import type { Meta, StoryObj } from "@storybook/react-vite";
import { EXAMPLE_AGENTS, LONG_TEXT, withFixtures } from "@sb/fixtures";
import { EXAMPLE_FRAMES, frame, seedFrames, seedView } from "@sb/fixtures/canvasScene";
import { uiStore } from "@/store/ui";
import { GroupBackdrops } from "./GroupBackdrops";
import { GroupLabels } from "./GroupLabels";

const world = (frames = EXAMPLE_FRAMES, more?: () => void) =>
  withFixtures({
    agents: EXAMPLE_AGENTS,
    apply: () => {
      seedView();
      seedFrames(frames);
      more?.();
    },
  });

const meta = {
  title: "Canvas/GroupLabels",
  component: GroupLabels,
  render: () => (
    <div className="relative h-96 w-full">
      <GroupBackdrops />
      <GroupLabels />
    </div>
  ),
  parameters: { pad: 0, docs: { story: { height: "384px" } }, ...world() },
} satisfies Meta<typeof GroupLabels>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Each group's label: its role's mark, its name, who works and who waits, the ⋯ menu. */
export const Labels: Story = {};
/** Over a picture: each label a glass tab on its frosted group. */
export const OverPicture: Story = { globals: { ground: "aurora" } };
/** Folded: only the label is left. */
export const Folded: Story = { parameters: world([{ ...EXAMPLE_FRAMES[0]!, group: { role: "backend", pantheon: "marvel", folded: true } }]) };
/** Its name edited in place. */
export const Renaming: Story = { parameters: world(EXAMPLE_FRAMES, () => uiStore.getState().setRenamingGroup("g-signin")) };
/** A long name and speciality. */
export const LongName: Story = {
  parameters: world([frame("g-signin", LONG_TEXT, 40, 80, 900, 200, ["t-hulk"], { group: { role: "testers", pantheon: "marvel", speciality: LONG_TEXT } })]),
};
