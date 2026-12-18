import type { Meta, StoryObj } from "@storybook/react-vite";
import { Compare } from "@sb/blocks/Compare";
import { withFixtures } from "@sb/fixtures";
import { BARE_ARG_TYPES, BARE_ARGS, describeRedesign, MOCKUP_ARG_TYPES, MOCKUP_ARGS, placeView, sceneFixtures, sceneView, Screen, Stacked, type MockupSet } from "@sb/fixtures/redesign";
import { NotificationsButton } from "@/notifications/NotificationPanel";
import { notificationPanelStore } from "@/notifications/panelStore";
import { ProjectView } from "@/shell/ProjectView";

const meta: Meta<{ mockups: MockupSet; bare: boolean }> = {
  title: "Redesign/Notifications",
  args: { ...MOCKUP_ARGS, ...BARE_ARGS },
  argTypes: { ...MOCKUP_ARG_TYPES, ...BARE_ARG_TYPES },
};

export default meta;
type Story = StoryObj<typeof meta>;

const open = () => notificationPanelStore.setState({ open: true, filter: "all" });

const CHANGES = [
  "Sections replace the type filters: Needs you 2 · With the Decider 1 · Finished 3",
  "Thor's question in the question shape: accent Yes, quiet No, Open",
  "Nehemia: Restart and Open as ghost words",
  "With the Decider: its answer, a countdown, Steer",
  "Unread by weight and ink, never a dot",
];
const NOTES = [
  "New behaviour: answering, Restart and Steer from the bell do not exist today.",
  "Today the bell says nothing of Sif's question, the Decider's; its 3 h old \"Ready\" is a past row.",
];

/** The inbox alone: the bell's panel beside its bell. */
export const Inbox: Story = {
  render: ({ mockups }) => (
    <div className="p-6">
      <Compare mockup={`${mockups}/06-notifications-crop.png`} height={570}>
        <div className="flex h-full w-[440px] items-start justify-end">
          <NotificationsButton />
        </div>
      </Compare>
    </div>
  ),
  parameters: {
    pad: 0,
    ...withFixtures(sceneFixtures({ apply: open })),
    docs: { ...describeRedesign("An inbox grouped by what you must do.", CHANGES, NOTES), story: { height: "680px", autoplay: true } },
  },
};

/** The same panel in place, beside the rail of today's project view. */
export const OnTheCanvas: Story = {
  render: ({ mockups, bare }, { id, globals }) =>
    bare ? (
      <ProjectView />
    ) : (
      <Stacked>
        <div className="p-6">
          <Compare mockup={`${mockups}/06-notifications.png`}>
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
    ...withFixtures(sceneView(open)),
    docs: {
      ...describeRedesign("An inbox grouped by what you must do.", ["The same panel beside the rail"], ["The real project view with the scene on its canvas, in a frame for looking only; terminals have no output here.", ...NOTES]),
      story: { height: "1320px", autoplay: true },
    },
  },
};
