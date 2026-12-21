import type { Meta, StoryObj } from "@storybook/react-vite";
import { screen, userEvent, within } from "storybook/test";
import { LONG_TEXT, exampleProjects, withFixtures } from "@sb/fixtures";
import { ELSEWHERE, seedElsewhere, type ElsewhereSeed } from "@sb/fixtures/shell";
import { WaitingElsewhere } from "./WaitingElsewhere";

const with_ = (agents: ElsewhereSeed[]) => withFixtures({ projects: exampleProjects(), ipc: { projects_of_nodes: {} }, apply: () => seedElsewhere(agents) });

const meta = {
  title: "Shell/WaitingElsewhere",
  component: WaitingElsewhere,
  render: () => (
    <div className="flex items-center gap-2">
      <WaitingElsewhere />
      <span className="text-xs text-dp-text-3">← the chip, drawn only while one waits</span>
    </div>
  ),
  parameters: { docs: { story: { height: "300px" } }, ...with_(ELSEWHERE) },
} satisfies Meta<typeof WaitingElsewhere>;

export default meta;
type Story = StoryObj<typeof meta>;

const openMenu: Story["play"] = async ({ canvasElement }) => {
  await userEvent.click(await within(canvasElement).findByRole("button"));
  await screen.findByRole("menu");
};

/** Two agents wait in two other projects. */
export const Two: Story = {};

/** Its menu: each agent, its question and its project, the one waiting longest first. */
export const Open: Story = { play: openMenu };

/** One agent, a long question, and a project Rust has not named yet. */
export const UnknownProjectLongQuestion: Story = {
  parameters: with_([{ id: "t-nehemia2", name: "Nehemia", message: LONG_TEXT, minutes: 30 }]),
  play: openMenu,
};

/** Nobody waits elsewhere: nothing is drawn. */
export const Nobody: Story = { parameters: with_([]) };
