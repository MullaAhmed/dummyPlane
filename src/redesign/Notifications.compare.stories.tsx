import type { Meta, StoryObj } from "@storybook/react-vite";
import { Compare } from "@sb/blocks/Compare";
import { withFixtures } from "@sb/fixtures";
import { BARE_ARG_TYPES, BARE_ARGS, describeRedesign, placeView, sceneFixtures, sceneView, Screen, Stacked } from "@sb/fixtures/redesign";
import { NotificationsButton } from "@/notifications/NotificationPanel";
import { notificationPanelStore } from "@/notifications/panelStore";
import { ProjectView } from "@/shell/ProjectView";

const meta: Meta<{ bare: boolean }> = { title: "Redesign/Notifications", args: BARE_ARGS, argTypes: BARE_ARG_TYPES };

export default meta;
type Story = StoryObj<typeof meta>;

const open = () => notificationPanelStore.setState({ open: true });

const CHANGES = [
  "Sections by what you must do take the place of filters by type: Needs you, With the Decider, Finished, Earlier",
  "What the Decider answers for you shows, where the bell said nothing of it",
  "The changes agents made keep a view of their own, with their Undo",
];
const NOTES = ["The mock-up's Yes and No, its Restart and its countdown are not built: the app cannot answer an agent from here, and a wrong one-click Yes is dangerous."];

/** The panel beside its bell. */
export const Inbox: Story = {
  render: (_, { globals }) => (
    <div className="p-6">
      <Compare before="notifications-alone" palette={globals.palette} width={384} height={640}>
        <div className="flex h-full w-[440px] items-start justify-end">
          <NotificationsButton />
        </div>
      </Compare>
    </div>
  ),
  parameters: { pad: 0, ...withFixtures(sceneFixtures({ apply: open })), docs: { ...describeRedesign("An inbox grouped by what you must do.", CHANGES, NOTES), story: { height: "760px", autoplay: true } } },
};

/** In place, beside the rail. */
export const OnTheCanvas: Story = {
  render: ({ bare }, { id, globals }) =>
    bare ? (
      <ProjectView />
    ) : (
      <Stacked>
        <div className="p-6">
          <Compare before="notifications-in-place" palette={globals.palette}>
            <Screen id={id} globals={globals} />
          </Compare>
        </div>
      </Stacked>
    ),
  play: async ({ args }) => {
    if (args.bare) await placeView();
  },
  parameters: { ground: "none", ...withFixtures(sceneView(open)), docs: { ...describeRedesign("An inbox grouped by what you must do.", CHANGES, NOTES), story: { height: "1320px", autoplay: true } } },
};
