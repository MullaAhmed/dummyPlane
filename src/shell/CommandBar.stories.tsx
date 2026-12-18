import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { EXAMPLE_AGENTS, EXAMPLE_GROUPS, LONG_TEXT, exampleProjects, withFixtures } from "@sb/fixtures";
import { seedCanvasView } from "@sb/fixtures/shell";
import { HINT_KEY } from "@/agents/history";
import { activeTerminalStore } from "@/canvas/activeTerminal";
import { CommandBar } from "./CommandBar";

/** The bar over the example agents; `tip` leaves the first-use tip undismissed. */
const bar = ({ selected = [], active = null, tip = false }: { selected?: string[]; active?: string | null; tip?: boolean } = {}) =>
  withFixtures({
    agents: EXAMPLE_AGENTS,
    groups: EXAMPLE_GROUPS,
    projects: exampleProjects(),
    settings: { [HINT_KEY]: !tip },
    apply: () => {
      seedCanvasView({ selectedIds: selected });
      activeTerminalStore.setState({ id: active });
    },
  });

const meta = {
  title: "Shell/CommandBar",
  component: CommandBar,
  // It stands at the bottom centre of the canvas and grows upwards.
  render: () => (
    <div className="flex h-56 items-end justify-center">
      <CommandBar />
    </div>
  ),
  parameters: { docs: { story: { height: "260px" } }, ...bar() },
} satisfies Meta<typeof CommandBar>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Nothing selected, no terminal entered. */
export const Empty: Story = {};
/** Before the first send, with agents to address as a group: the tip in the field. */
export const FirstUseTip: Story = { parameters: bar({ tip: true }) };
/** The terminal last entered is who Enter reaches: its chip. */
export const ActiveTerminal: Story = { parameters: bar({ active: "t-hulk" }) };
/** The selection is who Enter reaches: two agents' chips. */
export const Selection: Story = { parameters: bar({ selected: ["t-hulk", "t-thor"] }) };
/** A selected group: one chip. */
export const SelectedGroup: Story = { parameters: bar({ selected: ["g-signin"] }) };

/** A long message in the field, Send at its foot. */
export const LongMessage: Story = {
  parameters: bar({ active: "t-hulk" }),
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole("textbox"));
    await userEvent.paste(`${LONG_TEXT}. ${LONG_TEXT}.`);
  },
};

/** `@`: the list of who can be addressed, over the bar. */
export const MentionList: Story = {
  parameters: { docs: { story: { height: "520px" } }, ...bar() },
  render: () => (
    <div className="flex h-[480px] items-end justify-center">
      <CommandBar />
    </div>
  ),
  play: async ({ canvasElement }) => {
    await userEvent.type(within(canvasElement).getByRole("textbox"), "@");
  },
};
