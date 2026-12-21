import type { Meta, StoryObj } from "@storybook/react-vite";
import { EXAMPLE_AGENTS, EXAMPLE_GROUPS, exampleProjects, withFixtures } from "@sb/fixtures";
import type { CommandContext } from "@/commands/command";
import { DIAL_RADIUS } from "./gesture";
import { openRadial, type RadialOpen } from "./radialState";
import { RadialMenu, RingDrawing } from "./RadialMenu";
import { lineOf } from "./rings";
import { ringSlotsOf } from "./ringSlots";

const BASE: CommandContext = { project: true, workspaceId: "w1", terminalCount: 8, terminalId: "t-hulk" };

/** The ring as a right-click opens it, centred in the story's frame. */
const ring = (kind: RadialOpen["kind"], context: CommandContext = BASE, patch: Partial<RadialOpen> = {}) =>
  withFixtures({
    agents: EXAMPLE_AGENTS,
    groups: EXAMPLE_GROUPS,
    projects: exampleProjects(),
    apply: () => {
      const center = { x: window.innerWidth / 2, y: Math.min(window.innerHeight / 2, 280) };
      openRadial({ client: center, center, kind, context, pressed: false, sliding: false, hovered: null, ...patch });
    },
  });

const meta = {
  title: "Menus/RadialMenu",
  component: RadialMenu,
  render: () => (
    <div className="h-[560px]">
      <RadialMenu />
    </div>
  ),
  parameters: { pad: 0, docs: { story: { height: "560px" } }, ...ring("canvas", { ...BASE, terminalId: null }) },
} satisfies Meta<typeof RadialMenu>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The canvas's ring. */
export const Canvas: Story = {};
/** A terminal's ring. */
export const Terminal: Story = { parameters: ring("terminal") };
/** A group's ring. */
export const Group: Story = { parameters: ring("group", { ...BASE, groupId: "g-signin" }) };
/** A selection's ring. */
export const Selection: Story = { parameters: ring("selection", { ...BASE, selectionIds: ["t-hulk", "t-thor"] }) };
/** A wedge pointed at: the accent, moved out, its name at the hub. */
export const Pointed: Story = { parameters: ring("canvas", { ...BASE, terminalId: null }, { hovered: 0 }) };
/** The dial's wedges alone (RingDrawing), one of them held down. */
export const WedgesPressed: Story = {
  render: () => (
    <div className="dp-radial relative mx-auto" style={{ width: 2 * DIAL_RADIUS, height: 2 * DIAL_RADIUS }}>
      <div className="absolute" style={{ left: "50%", top: "50%" }}>
        <RingDrawing lines={ringSlotsOf("canvas", BASE).map((slot) => lineOf(slot, BASE))} pointed={2} pressed={2} chipData={(place) => ({ "data-place": place })} />
      </div>
    </div>
  ),
};
