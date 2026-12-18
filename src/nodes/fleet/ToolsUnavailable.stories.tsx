import type { Meta, StoryObj } from "@storybook/react-vite";
import { ToolsUnavailable } from "./ToolsUnavailable";

const meta = {
  title: "Nodes/Fleet/ToolsUnavailable",
  component: ToolsUnavailable,
  args: { nodeId: "tu-1", message: "The dummyPlane tools server did not start: its port is taken." },
  render: (args) => (
    <div className="relative h-72 w-[600px] rounded-xl bg-dp-terminal">
      <ToolsUnavailable {...args} />
    </div>
  ),
  parameters: { docs: { story: { height: "340px" } } },
} satisfies Meta<typeof ToolsUnavailable>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Over the terminal's dark body, on a surface card: why, what follows, Try again. */
export const Default: Story = {};
/** A long reason wraps inside the card. */
export const LongMessage: Story = { args: { message: "The dummyPlane tools server did not start: the port it listens on is taken by another program, and the next three ports after it are taken too. Close what holds them, then try again." } };
