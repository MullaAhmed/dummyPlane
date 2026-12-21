import type { Meta, StoryObj } from "@storybook/react-vite";
import { fireEvent } from "storybook/test";
import { EXAMPLE_AGENTS, EXAMPLE_GROUPS, withFixtures } from "@sb/fixtures";
import { found, nodeElement, seedScene } from "@sb/fixtures/agentsArea";
import { uiStore, type Placement } from "@/store/ui";
import { defaultLaunchOptions } from "./launchAgent";
import { PlacementGhost } from "./PlacementGhost";

const agent = (): Placement => ({ agent: "claude", options: defaultLaunchOptions() });

const placing = (placement: () => Placement) =>
  withFixtures({
    apply: () => {
      seedScene([], { zoom: 0.6 });
      uiStore.getState().setPlacing(placement());
    },
  });

const meta = {
  title: "Agents/PlacementGhost",
  component: PlacementGhost,
  render: () => (
    <div className="h-[640px]">
      <PlacementGhost />
    </div>
  ),
  parameters: { docs: { story: { height: "640px", autoplay: true } }, ...placing(agent) },
} satisfies Meta<typeof PlacementGhost>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Before the pointer moves: the outline waits in the middle of the work area, the notice under the tabs. */
export const Agent: Story = {};

/** A Fleet is taller. */
export const Fleet: Story = { parameters: placing(() => ({ fleet: true })) };

/** Over a group: the outline is the cell the agent would take, and the notice names the group. */
export const IntoGroup: Story = {
  parameters: withFixtures({
    agents: EXAMPLE_AGENTS,
    groups: EXAMPLE_GROUPS,
    apply: () => {
      const inGroup = EXAMPLE_AGENTS.filter((a) => a.group === EXAMPLE_GROUPS[0].id).slice(0, 2);
      seedScene(
        inGroup.map((a, i) => ({ ...nodeElement(a.id, "terminal", 40 + i * 760, 60), frameId: EXAMPLE_GROUPS[0].id })),
        { zoom: 0.4 },
      );
      uiStore.getState().setPlacing(agent());
    },
  }),
  play: async () => {
    fireEvent.pointerMove(await found(".cursor-crosshair"), { clientX: 320, clientY: 300 });
  },
};

/** Nothing being placed: nothing on screen. */
export const Idle: Story = { parameters: withFixtures({ apply: () => uiStore.getState().setPlacing(null) }) };
