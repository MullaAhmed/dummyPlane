import type { Meta, StoryObj } from "@storybook/react-vite";
import { TONES } from "@/openui/tones";
import { VerdictMark } from "./VerdictMark";

const meta = {
  title: "Nodes/Output/VerdictMark",
  component: VerdictMark,
  args: { tone: "success" },
  parameters: { docs: { story: { height: "90px" } } },
} satisfies Meta<typeof VerdictMark>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A check. */
export const Success: Story = {};
/** A triangle. */
export const Warning: Story = { args: { tone: "warning" } };
/** An octagon. */
export const Danger: Story = { args: { tone: "danger" } };
/** An "i". */
export const Info: Story = { args: { tone: "info" } };
/** No verdict yet, or a neutral one: the panel. */
export const None: Story = { args: { tone: null } };
/** All in a row: apart by shape as much as colour. */
export const AllTones: Story = {
  render: () => (
    <div className="flex gap-6">
      {[null, ...TONES].map((tone) => (
        <span key={String(tone)} className="flex items-center gap-2 text-(length:--text-ui) text-dp-text-2">
          <VerdictMark tone={tone} />
          {tone ?? "none"}
        </span>
      ))}
    </div>
  ),
};
