import type { Meta, StoryObj } from "@storybook/react-vite";
import { payloadOf } from "@sb/fixtures/nodes";
import type { AgentSeed } from "@sb/fixtures";
import { ResumeCard } from "./ResumeCard";

const payload = (patch: AgentSeed["payload"] = {}, agent: AgentSeed["agent"] = "claude") => payloadOf({ id: "rs", name: "Hulk", state: "stopped", agent, payload: patch });
const SESSION = "00000000-0000-4000-8000-000000000003";

/** The card floats over the terminal's body: here, a plain dark box of its size. */
const meta = {
  title: "Nodes/Terminal/ResumeCard",
  component: ResumeCard,
  args: { nodeId: "rs", status: { state: "stopped" }, payload: payload({ sessionId: SESSION }) },
  render: (args) => (
    <div className="relative h-28 w-[560px] rounded-xl bg-dp-terminal">
      <ResumeCard {...args} />
    </div>
  ),
  parameters: { docs: { story: { height: "180px" } } },
} satisfies Meta<typeof ResumeCard>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A conversation to take up: Resume. */
export const Resume: Story = {};
/** A shell, or an agent with no conversation: Relaunch. */
export const Relaunch: Story = { args: { payload: payload({}, "shell") } };
/** Claude quit and the shell runs on. */
export const ClaudeLeft: Story = { args: { status: { state: "running" }, left: true } };
/** A one-off command (an installer): only the click runs it again. */
export const OneShot: Story = { args: { payload: payload({ oneShot: true, command: "npm i -g example" }, "custom") } };
/** After a process that exited. */
export const Exited: Story = { args: { status: { state: "exited", code: 1 } } };
/** A running terminal: nothing. */
export const Running: Story = { args: { status: { state: "running" } } };
/** A narrow node: the hint cuts. */
export const Narrow: Story = {
  render: (args) => (
    <div className="relative h-28 w-[260px] rounded-xl bg-dp-terminal">
      <ResumeCard {...args} />
    </div>
  ),
};
