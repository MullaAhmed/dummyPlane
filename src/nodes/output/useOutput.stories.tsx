import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { withFixtures } from "@sb/fixtures";
import { nodeRecord, seedRecords } from "@sb/fixtures/nodes";
import { REPORT_UI } from "@sb/fixtures/nodes-outputs";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { OutputMenuRows } from "./useOutput";

/** The output the rows act on: its zoom greys the rows at a limit. */
function zoomed(zoom?: number) {
  return withFixtures({ apply: () => seedRecords({ "om-1": nodeRecord("output", { title: "Test run", ui: REPORT_UI, source: "om-hulk", updatedAt: Date.now(), zoom }) }) });
}

const meta = {
  title: "Nodes/Output/OutputMenuRows",
  component: OutputMenuRows,
  args: { nodeId: "om-1", ui: REPORT_UI, source: false, onSource: () => {} },
  render: (args) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm">
          Output menu
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <OutputMenuRows {...args} />
      </DropdownMenuContent>
    </DropdownMenu>
  ),
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole("button", { name: "Output menu" }));
  },
  parameters: { docs: { story: { height: "360px" } }, ...zoomed() },
} satisfies Meta<typeof OutputMenuRows>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The rows of an output's "⋯", at 100%: nothing to go back to. */
export const Drawn: Story = {};
/** While its source shows: "Show output". */
export const SourceShown: Story = { args: { source: true } };
/** At the most, 200%: Zoom in is off. */
export const ZoomAtMost: Story = { parameters: zoomed(2) };
/** At the least, 50%: Zoom out is off. */
export const ZoomAtLeast: Story = { parameters: zoomed(0.5) };
