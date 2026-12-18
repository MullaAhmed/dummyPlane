import type { Meta, StoryObj } from "@storybook/react-vite";
import type { TerminalPayload } from "@/nodes/types";
import { StatusPill } from "@/nodes/terminal/StatusPill";
import { AutonomyMark } from "./AutonomyMark";

const agent = (patch: Partial<TerminalPayload> = {}): TerminalPayload => ({ title: "Hulk", name: "Hulk", agent: "claude", cwd: "D:/Projects/example-project", shell: "default", command: "", ...patch });

const meta = {
  title: "Autonomy/AutonomyMark",
  component: AutonomyMark,
  args: { payload: agent({ autonomous: true }) },
} satisfies Meta<typeof AutonomyMark>;

export default meta;
type Story = StoryObj<typeof meta>;

/** "Auto": this agent will not wait for the user. */
export const Auto: Story = {};

/** "Decider": the agent that answers the others' waits. */
export const Decider: Story = { args: { payload: agent({ name: "Decider", decider: true }) } };

/** An agent not autonomous, and a shell: nothing. */
export const Nothing: Story = {
  render: () => (
    <div className="flex items-center gap-2 text-xs text-dp-text-3">
      Nothing follows:
      <AutonomyMark payload={agent()} />
      <AutonomyMark payload={agent({ agent: "shell", autonomous: true })} />
    </div>
  ),
};

/** Beside the name and the status pill, as a terminal's header places it. */
export const InAHeader: Story = {
  render: () => (
    <div className="dp-glass-strong grid w-80 gap-2 rounded-lg p-3 text-(length:--text-ui) text-dp-text">
      {[agent({ autonomous: true }), agent({ name: "Decider", decider: true })].map((payload) => (
        <div key={payload.name} className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate">{payload.name}</span>
          <AutonomyMark payload={payload} />
          <StatusPill status={{ state: "running" }} activity={{ activity: "working", since: Date.now() }} indigo={false} />
        </div>
      ))}
    </div>
  ),
};
