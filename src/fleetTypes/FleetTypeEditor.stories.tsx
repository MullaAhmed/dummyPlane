import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { PROJECT_ID, examplePresets, exampleProjects, withFixtures } from "@sb/fixtures";
import { exampleFleetTypes, inPane, seedFleetTypes } from "@sb/fixtures/settings";
import { FleetTypeEditor } from "./FleetTypeEditor";

const TYPES = exampleFleetTypes();

const meta = {
  title: "Fleets/FleetTypeEditor",
  component: FleetTypeEditor,
  args: {
    projectId: PROJECT_ID,
    type: TYPES[0],
    presets: examplePresets().presets,
    presetsReady: true,
    fresh: false,
    onFreshDone: () => {},
    onDuplicate: () => {},
    onDelete: () => {},
  },
  decorators: [inPane(760, 820)],
  parameters: {
    docs: { story: { height: "800px" } },
    ...withFixtures({ projects: exampleProjects(), presets: examplePresets(), apply: () => seedFleetTypes() }),
  },
} satisfies Meta<typeof FleetTypeEditor>;

export default meta;
type Story = StoryObj<typeof meta>;

const tab =
  (name: string): Story["play"] =>
  async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole("tab", { name }));
  };

/** The workflow: roles as lanes, phases as columns. */
export const Workflow: Story = {};

/** The type's settings: its name, and how a mission of it runs. */
export const Settings: Story = { play: tab("Settings") };

/** The playbook the Fleet reads. */
export const Playbook: Story = { play: tab("Playbook") };

/** A type just made: it opens on General, its name field ready. */
export const Fresh: Story = { args: { fresh: true } };

/** No phase yet. */
export const NoPhases: Story = { args: { type: TYPES[1] } };
