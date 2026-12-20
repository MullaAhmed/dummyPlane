import type { Meta, StoryObj } from "@storybook/react-vite";
import { Compare } from "@sb/blocks/Compare";
import { withFixtures } from "@sb/fixtures";
import { BARE_ARG_TYPES, BARE_ARGS, describeRedesign, placeView, sceneFixtures, sceneView, Screen, Stacked } from "@sb/fixtures/redesign";
import { AgentsPanel } from "@/agents/AgentsPanel";
import { ProjectView } from "@/shell/ProjectView";

const meta: Meta<{ bare: boolean }> = { title: "Redesign/AgentsPanel", tags: ["off-screen"], args: BARE_ARGS, argTypes: BARE_ARG_TYPES };

export default meta;
type Story = StoryObj<typeof meta>;

const CHANGES = [
  "Two lines a row: who and where it stands, then its task, how long and its memory",
  "A wait and a failure take their colour in the word too; Asleep has a mark of its own",
  "A failed agent is no longer counted as Ready",
  "The filters hold on one line",
];

/** The dropdown alone: the app no longer shows it, its redesign is on hold. */
export const Alone: Story = {
  render: (_, { globals }) => (
    <div className="p-6">
      <Compare before="agents-alone" palette={globals.palette} width={336} height={760}>
        {/* The lane's own offsets, cancelled: the dropdown stands at the top of its box, as tall as it. */}
        <div className="relative h-full w-[336px] [&>aside]:top-0! [&>aside]:right-0! [&>aside]:max-h-full!">
          <AgentsPanel />
        </div>
      </Compare>
    </div>
  ),
  parameters: { pad: 0, ...withFixtures(sceneFixtures()), docs: { ...describeRedesign("One job: who is here and where each stands.", CHANGES), story: { height: "860px" } } },
};

/** In place, over the canvas: now without it, the title bar's count lists the agents. */
export const OnTheCanvas: Story = {
  render: ({ bare }, { id, globals }) =>
    bare ? (
      <ProjectView />
    ) : (
      <Stacked>
        <div className="p-6">
          <Compare before="agents-in-place" palette={globals.palette}>
            <Screen id={id} globals={globals} />
          </Compare>
        </div>
      </Stacked>
    ),
  play: async ({ args }) => {
    if (args.bare) await placeView();
  },
  parameters: { ground: "none", ...withFixtures(sceneView()), docs: { ...describeRedesign("One job: who is here and where each stands.", CHANGES, ["Terminals have no output here."]), story: { height: "1320px", autoplay: true } } },
};
