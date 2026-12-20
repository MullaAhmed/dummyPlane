import type { Meta, StoryObj } from "@storybook/react-vite";
import { LONG_TEXT } from "@sb/fixtures";
import { Button } from "@/components/ui/button";
import type { DotState } from "../terminal/StatusDot";
import { StatusLine } from "./StatusLine";

const STATES: DotState[] = ["working", "waiting", "idle", "done", "starting", "stopped", "asleep", "error"];

const meta = {
  title: "Nodes/Foot/StatusLine",
  component: StatusLine,
  args: { dot: "working", label: "Working" },
  render: (args) => (
    <div className="w-[480px] rounded-lg border border-dp-line bg-dp-terminal-head">
      <StatusLine {...args} />
    </div>
  ),
  parameters: { docs: { story: { height: "100px" } } },
} satisfies Meta<typeof StatusLine>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The dot and the state's word. */
export const Default: Story = {};
/** Quiet facts after it, parted by a middle dot; empty ones are left out. */
export const Facts: Story = { args: { facts: ["4 min", "from Atlas", null, false, "auth-fix (dummyplane/auth-fix)"] } };
/** One quiet action at the end of the line. */
export const EndAction: Story = { args: { facts: ["4 min"], end: <Button variant="ghost" size="xs">Link</Button> } };
/** A long fact: cut with an ellipsis, the state stays. */
export const LongText: Story = { args: { facts: [LONG_TEXT], end: <Button variant="ghost" size="xs">Link</Button> } };
/** A label with a tooltip: an error's message. */
export const ErrorWithMessage: Story = { args: { dot: "error", label: "Error", title: "The CLI could not start." } };
/** The label at the UI step, medium, as the mission panel's. */
export const LabelStyle: Story = { args: { labelClassName: "text-(length:--text-ui) font-medium", facts: ["2 of 3 tasks"] } };
/** Every dot the line takes. */
export const AllDots: Story = {
  render: () => (
    <div className="flex w-[280px] flex-col rounded-lg border border-dp-line bg-dp-terminal-head">
      {STATES.map((dot) => (
        <StatusLine key={dot} dot={dot} label={dot} facts={["4 min"]} />
      ))}
    </div>
  ),
};
