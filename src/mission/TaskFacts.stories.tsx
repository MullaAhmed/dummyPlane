import type { Meta, StoryObj } from "@storybook/react-vite";
import { examplePresets, exampleProjects, LONG_TEXT, withFixtures } from "@sb/fixtures";
import { FLEET_ID, planned, seedFleet } from "@sb/fixtures/canvas";
import { InNode } from "@sb/fixtures/canvasViews";
import { TaskFacts } from "./TaskFacts";

const meta = {
  title: "Fleet/TaskFacts",
  component: TaskFacts,
  args: { nodeId: FLEET_ID, task: { lane: "api", phase: "Build" }, lead: ["waits for Sign-in page"] },
  render: (args) => (
    <InNode>
      <TaskFacts {...args} />
    </InNode>
  ),
  parameters: withFixtures({ projects: exampleProjects(), presets: examplePresets(), apply: () => seedFleet(planned()) }),
} satisfies Meta<typeof TaskFacts>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Why it waits, its lane, its phase. */
export const Waiting: Story = {};
/** A role with its preset, of a typed fleet. */
export const RoleAndPreset: Story = { args: { task: { role: { name: "Fixer" }, preset: { id: "a3", name: "Design reviewer" }, phase: "Fix" }, lead: [] } };
/** A preset deleted since: in the wait tone. */
export const DeletedPreset: Story = { args: { task: { role: { name: "Fixer" }, preset: { id: "gone", name: "Debugger" }, phase: "Fix" }, lead: [] } };
/** A role on a preset of its own name: said once. */
export const SameName: Story = { args: { task: { role: { name: "Design reviewer" }, preset: { id: "a3", name: "Design reviewer" } }, lead: [] } };
/** Nothing to say: no line. */
export const Nothing: Story = { args: { task: {}, lead: [] } };
/** Cut at the line's end, its whole text its native title. */
export const Truncated: Story = { args: { lead: [LONG_TEXT] } };
/** In a narrow column, on as many lines as it takes. */
export const Wrapped: Story = { args: { lead: [LONG_TEXT], wrap: true } };
