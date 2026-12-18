import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { PROJECT_ID, examplePresets, exampleProjects, fails, withFixtures } from "@sb/fixtures";
import { inPane, seedFleetTypes, hangs, releaseHeld } from "@sb/fixtures/settings";
import FleetTypesSection from "./FleetTypesSection";
import { fleetTypesStore } from "./store";

const meta = {
  title: "Fleets/FleetTypesSection",
  component: FleetTypesSection,
  decorators: [inPane(780)],
  parameters: {
    docs: { story: { height: "820px" } },
    ...withFixtures({ projects: exampleProjects(), presets: examplePresets(), apply: () => seedFleetTypes() }),
  },
} satisfies Meta<typeof FleetTypesSection>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The repo's types down the left, the first one's workflow at the right. */
export const Types: Story = {};

/** The built-in Generic type, read only, with how a Fleet runs. */
export const Generic: Story = {
  play: async ({ canvasElement }) => {
    const row = canvasElement.querySelector<HTMLElement>('[data-fleet-type="generic"]');
    if (row) await userEvent.click(row);
  },
};

/** No type of its own yet: the two ways to make the first one. */
export const NoTypes: Story = { parameters: withFixtures({ projects: exampleProjects(), presets: examplePresets(), apply: () => seedFleetTypes([]) }) };

/** The templates tab. */
export const Templates: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole("tab", { name: /Templates/ }));
  },
};

/** No project open: the Fleet's CLI stays in reach. */
export const NoProject: Story = { parameters: withFixtures({ projects: exampleProjects(), open: null }) };

/** Still reading. */
export const Loading: Story = {
  beforeEach: () => releaseHeld,
  parameters: withFixtures({
    projects: exampleProjects(),
    apply: () => {},
    ipc: { get_setting: hangs },
  }),
};

/** They could not be read. */
export const ReadError: Story = {
  parameters: withFixtures({
    projects: exampleProjects(),
    apply: () => fleetTypesStore.setState({ status: { [PROJECT_ID]: "error" } }),
    ipc: { get_setting: fails("io", "The settings database could not be read.") },
  }),
};
