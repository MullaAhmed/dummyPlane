import type { Meta, StoryObj } from "@storybook/react-vite";
import { screen, userEvent, within } from "storybook/test";
import { EXAMPLE_AGENTS, EXAMPLE_GROUPS, withFixtures } from "@sb/fixtures";
import { WorkingCount } from "./WorkingCount";

const meta = {
  title: "Shell/WorkingCount",
  component: WorkingCount,
  parameters: { docs: { story: { height: "100px" } }, ...withFixtures({ agents: EXAMPLE_AGENTS, groups: EXAMPLE_GROUPS }) },
} satisfies Meta<typeof WorkingCount>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Opens the count's list. */
const opened: Story["play"] = async ({ canvasElement }) => {
  await userEvent.click(within(canvasElement).getByRole("button"));
  await screen.findByRole("menu");
};

/** Two of the eight example agents work. */
export const Working: Story = {};

/** Nobody works: the count stays, its dot the resting ring. */
export const None: Story = { parameters: withFixtures({ agents: EXAMPLE_AGENTS.map((a) => ({ ...a, state: "ready" as const })), groups: EXAMPLE_GROUPS }) };

/** A large count. */
export const Many: Story = {
  parameters: withFixtures({ agents: Array.from({ length: 24 }, (_, i) => ({ id: `t-${i}`, name: `Loki ${i + 1}`, state: "working" as const })), groups: [] }),
};

/** Its list, the app's agent list for now: who works on this canvas, on what and for how long. */
export const List: Story = { play: opened, parameters: { docs: { story: { height: "260px", autoplay: true } } } };

/** Its list with nobody at work. */
export const ListEmpty: Story = { ...None, play: opened };
