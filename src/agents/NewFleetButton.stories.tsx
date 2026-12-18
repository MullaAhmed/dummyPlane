import type { Meta, StoryObj } from "@storybook/react-vite";
import { exampleProjects, withFixtures } from "@sb/fixtures";
import { fleetTypeSettings, machine, press } from "@sb/fixtures/agentsArea";
import { NewFleetButton } from "./NewFleetButton";

const world = (settings: Record<string, unknown> = {}, missing: Parameters<typeof machine>[0] = []) =>
  withFixtures({ projects: exampleProjects(), settings, ...machine(missing) });

const meta = {
  title: "Agents/NewFleetButton",
  component: NewFleetButton,
  render: () => (
    <div className="flex h-[260px] justify-end pr-[40%]">
      <NewFleetButton />
    </div>
  ),
  parameters: { docs: { story: { height: "260px", autoplay: true } }, ...world() },
} satisfies Meta<typeof NewFleetButton>;

export default meta;
type Story = StoryObj<typeof meta>;

/** No fleet types in the repo: a press makes the Generic fleet. */
export const NoTypes: Story = {};

/** With fleet types: closed. */
export const WithTypes: Story = { parameters: world(fleetTypeSettings()) };

/** Its list, Generic first. */
export const TypesOpen: Story = {
  parameters: world(fleetTypeSettings()),
  play: async () => press('[data-new-fleet][aria-haspopup="menu"]'),
};

/** No CLI that runs a Fleet: greyed, the reason in its hint. */
export const NoFleetCli: Story = { parameters: world({}, ["claude", "codex"]) };
