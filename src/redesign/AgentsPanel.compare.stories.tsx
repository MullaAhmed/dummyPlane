import type { Meta, StoryObj } from "@storybook/react-vite";
import { Compare } from "@sb/blocks/Compare";
import { withFixtures } from "@sb/fixtures";
import { BARE_ARG_TYPES, BARE_ARGS, describeRedesign, MOCKUP_ARG_TYPES, MOCKUP_ARGS, placeView, sceneFixtures, sceneView, Screen, Stacked, type MockupSet } from "@sb/fixtures/redesign";
import { AgentsPanel } from "@/agents/AgentsPanel";
import { ProjectView } from "@/shell/ProjectView";

const meta: Meta<{ mockups: MockupSet; bare: boolean }> = {
  title: "Redesign/AgentsPanel",
  args: { ...MOCKUP_ARGS, ...BARE_ARGS },
  argTypes: { ...MOCKUP_ARG_TYPES, ...BARE_ARG_TYPES },
};

export default meta;
type Story = StoryObj<typeof meta>;

const CHANGES = [
  "Filters as 6px tags with mono counts: All 8 · Waiting 1 · Working 3 · Ready 1 · Stopped 3",
  "Two-line rows: mark, name, CLI mark and label, state word; then the task, time · RAM in mono",
  "Asleep has its own dashed ring; Sif reads With the Decider",
  "Over 4 GB: a triangle with the figure",
  "No questions, answers or reports: those live in Notifications",
];
const NOTES = ["Nehemia's report is Failed: today it counts under Ready (Ready 2, Stopped 2), in the mock-up under Stopped."];

/** The panel alone. */
export const Alone: Story = {
  render: ({ mockups }) => (
    <div className="p-6">
      <Compare mockup={`${mockups}/02-agents-panel-crop.png`} height={604}>
        {/* The lane's own offsets, cancelled: the panel stands at the top of its box, as tall as it. */}
        <div className="relative h-full w-[356px] [&>aside]:top-0! [&>aside]:right-[10px]! [&>aside]:max-h-full!">
          <AgentsPanel />
        </div>
      </Compare>
    </div>
  ),
  parameters: {
    pad: 0,
    ...withFixtures(sceneFixtures()),
    docs: { ...describeRedesign("One job per surface: who is here and where each stands.", CHANGES, NOTES), story: { height: "760px" } },
  },
};

/** The same roster in place, over today's canvas. */
export const OnTheCanvas: Story = {
  render: ({ mockups, bare }, { id, globals }) =>
    bare ? (
      <ProjectView />
    ) : (
      <Stacked>
        <div className="p-6">
          <Compare mockup={`${mockups}/02-agents-panel.png`}>
            <Screen id={id} globals={globals} />
          </Compare>
        </div>
      </Stacked>
    ),
  play: async ({ args }) => {
    if (args.bare) await placeView();
  },
  parameters: {
    ground: "none",
    ...withFixtures(sceneView()),
    docs: {
      ...describeRedesign("One job per surface.", ["The same roster over today's canvas"], ["The real project view with the scene on its canvas, in a frame for looking only; terminals have no output here.", ...NOTES]),
      story: { height: "1320px", autoplay: true },
    },
  },
};
