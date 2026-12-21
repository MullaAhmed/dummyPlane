import type { Meta, StoryObj } from "@storybook/react-vite";
import { menuLayoutStore } from "@/menus/menuLayout";
import { exampleProjects, withFixtures } from "@sb/fixtures";
import { inPane } from "@sb/fixtures/settings";
import { RingEditor } from "./RingEditor";

const meta = {
  title: "Settings/RingEditor",
  component: RingEditor,
  args: { menu: "ring.canvas" },
  decorators: [inPane(780)],
  parameters: { docs: { story: { height: "820px" } }, ...withFixtures({ projects: exampleProjects() }) },
} satisfies Meta<typeof RingEditor>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The canvas's ring. */
export const Canvas: Story = {};

/** A terminal's ring. */
export const Terminal: Story = { args: { menu: "ring.terminal" } };

/** A group's ring. */
export const Group: Story = { args: { menu: "ring.group" } };

/** Chips moved: some in More, some hidden, Reset offered. */
export const Changed: Story = {
  parameters: withFixtures({
    projects: exampleProjects(),
    apply: () => menuLayoutStore.setState({ loaded: true, layouts: { "ring.canvas": { ring: ["agent.console"], more: ["canvas.overview"], hidden: ["agent.launch.codex"] } } }),
  }),
};
