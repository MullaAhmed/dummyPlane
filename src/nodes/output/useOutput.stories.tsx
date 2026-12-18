import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { REPORT_UI } from "@sb/fixtures/nodes-outputs";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { OutputMenuRows } from "./useOutput";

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
  parameters: { docs: { story: { height: "240px" } } },
} satisfies Meta<typeof OutputMenuRows>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The rows of an output's "⋯". */
export const Drawn: Story = {};
/** While its source shows: "Show output". */
export const SourceShown: Story = { args: { source: true } };
