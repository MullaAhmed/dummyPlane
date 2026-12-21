import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent } from "storybook/test";
import { PROJECT_ID, examplePresets, exampleProjects, withFixtures } from "@sb/fixtures";
import { exampleFleetTypes, inPane, seedFleetTypes } from "@sb/fixtures/settings";
import { WorkflowTab } from "./WorkflowTab";

const TYPES = exampleFleetTypes();

const meta = {
  title: "Fleets/WorkflowTab",
  component: WorkflowTab,
  args: { projectId: PROJECT_ID, type: TYPES[0], presets: examplePresets().presets, presetsReady: true },
  decorators: [inPane(720, 820)],
  parameters: {
    docs: { story: { height: "760px" } },
    ...withFixtures({ projects: exampleProjects(), presets: examplePresets(), apply: () => seedFleetTypes() }),
  },
} satisfies Meta<typeof WorkflowTab>;

export default meta;
type Story = StoryObj<typeof meta>;

const press =
  (selector: string): Story["play"] =>
  async ({ canvasElement }) => {
    const button = canvasElement.querySelector<HTMLElement>(selector);
    if (button) await userEvent.click(button);
  };

/** The grid. */
export const Grid: Story = {};

/** A lane opened: the role's card under the grid. */
export const LaneOpen: Story = { play: press('[data-workflow-lane="Correctness reviewer"] th button') };

/** A phase opened. */
export const PhaseOpen: Story = { play: press('[data-workflow-phase="Review"]') };

/** Roles with no phase. */
export const NoPhases: Story = { args: { type: TYPES[1] } };

/** No role and no phase. */
export const Empty: Story = { args: { type: { ...TYPES[1], roles: [], phases: [] } } };
