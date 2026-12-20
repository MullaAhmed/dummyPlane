import type { Meta, StoryObj } from "@storybook/react-vite";
import { exampleProjects, withFixtures } from "@sb/fixtures";
import { nodeRecord, seedRecords } from "@sb/fixtures/nodes";
import { REPORT_UI, verdictUi } from "@sb/fixtures/nodes-outputs";
import { OutputWorkspace } from "./OutputWorkspace";

const output = (ui: string | null, zoom?: number) =>
  withFixtures({
    projects: exampleProjects(),
    agents: [{ id: "ow-hulk", name: "Hulk", state: "working" }],
    apply: () => {
      if (ui !== null) seedRecords({ "ow-1": nodeRecord("output", { title: "Test run", ui, source: "ow-hulk", updatedAt: Date.now() - 3 * 60_000, zoom }) });
    },
  });

const meta = {
  title: "Nodes/Output/OutputWorkspace",
  component: OutputWorkspace,
  args: { nodeId: "ow-1" },
  render: (args) => (
    <div className="relative h-[720px] w-full">
      <OutputWorkspace {...args} />
    </div>
  ),
  parameters: { ...output(REPORT_UI), pad: 0, docs: { story: { height: "760px" } } },
} satisfies Meta<typeof OutputWorkspace>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The output large, in a tab of its own: a centred column, its head, back to the canvas. */
export const Report: Story = {};
/** Its content at 150%, the tab's head says so. */
export const ZoomedIn: Story = { parameters: output(REPORT_UI, 1.5) };
/** At 50%. */
export const ZoomedOut: Story = { parameters: output(REPORT_UI, 0.5) };
/** A short one. */
export const Short: Story = { parameters: output(verdictUi("success", "All checks pass")) };
/** Its record is gone. */
export const Missing: Story = { parameters: output(null) };
