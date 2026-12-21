import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent } from "storybook/test";
import { menuLayoutStore } from "@/menus/menuLayout";
import { exampleProjects, withFixtures } from "@sb/fixtures";
import { inPane } from "@sb/fixtures/settings";
import MenusSection from "./MenusSection";

const meta = {
  title: "Settings/Menus",
  component: MenusSection,
  decorators: [inPane(780)],
  parameters: { docs: { story: { height: "820px" } }, ...withFixtures({ projects: exampleProjects() }) },
} satisfies Meta<typeof MenusSection>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Picks a menu of the list down the left. */
const pick =
  (id: string): Story["play"] =>
  async ({ canvasElement }) => {
    const row = canvasElement.querySelector<HTMLElement>(`[data-menu-pick="${id}"]`);
    if (row) await userEvent.click(row);
  };

/** The canvas ring: its live preview, then its chips. */
export const CanvasRing: Story = {};

/** A list menu: pinned, its sections, what is hidden. */
export const TerminalMenu: Story = { play: pick("menu.terminal") };

/** The gear's menu. */
export const GearMenu: Story = { play: pick("menu.gear") };

/** A ring changed: its row says so, and Reset is offered. */
export const Changed: Story = {
  parameters: withFixtures({
    projects: exampleProjects(),
    apply: () =>
      menuLayoutStore.setState({ loaded: true, layouts: { "ring.canvas": { ring: ["agent.console", "canvas.overview"], more: [], hidden: ["agent.launch.codex"] } } }),
  }),
};
