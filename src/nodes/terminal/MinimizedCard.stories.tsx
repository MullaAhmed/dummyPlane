import type { Meta, StoryObj } from "@storybook/react-vite";
import { LONG_TEXT, withFixtures, type AgentSeed } from "@sb/fixtures";
import { NodeBox, payloadOf } from "@sb/fixtures/nodes";
import { useActivity } from "@/store/agentActivity";
import { terminalOf, useNodes } from "@/store/nodes";
import { useTerminalStatus } from "@/store/terminalStatus";
import { MinimizedCard } from "./MinimizedCard";

const seed = (id: string, state: AgentSeed["state"], patch: Partial<AgentSeed> = {}): AgentSeed => ({ id, name: "Hulk", state, ...patch, payload: { title: "Sign-in rework", minimized: true, ...patch.payload } });

function Live({ nodeId }: { nodeId: string }) {
  const payload = useNodes((s) => terminalOf(s.nodes[nodeId]));
  const status = useTerminalStatus(nodeId);
  const activity = useActivity(nodeId);
  return payload ? <MinimizedCard nodeId={nodeId} payload={payload} status={status} activity={activity} /> : null;
}

function story(s: AgentSeed, width = 360) {
  return {
    render: () => (
      <NodeBox width={width} height={72}>
        <div className="h-full overflow-hidden rounded-xl border border-dp-line">
          <Live nodeId={s.id} />
        </div>
      </NodeBox>
    ),
    parameters: withFixtures({ agents: [s] }),
  };
}

const meta = {
  title: "Nodes/Terminal/MinimizedCard",
  component: MinimizedCard,
  args: { nodeId: "mc-working", payload: payloadOf(seed("mc-working", "working")), status: { state: "running" } },
  parameters: { docs: { story: { height: "130px" } } },
} satisfies Meta<typeof MinimizedCard>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Working, with the step under way. */
export const Working: Story = story(seed("mc-working", "working", { payload: { steps: [{ title: "Read the auth code", state: "en_cours" }] } }));
/** It waits for the user. */
export const Waiting: Story = story(seed("mc-waiting", "waiting"));
/** Its report's first line. */
export const Done: Story = story(seed("mc-done", "done", { summary: "Docs check: 4 links fixed, 1 left." }));
/** Blocked, with what it needs. */
export const Blocked: Story = story(seed("mc-blocked", "blocked", { summary: "Needs a login to the package registry." }));
/** Failed. */
export const Failed: Story = story(seed("mc-failed", "failed", { summary: "Two end-to-end tests still fail." }));
/** Stopped by dummyPlane, its report kept. */
export const Asleep: Story = story(seed("mc-asleep", "stopped", { payload: { stoppedFinished: true, lastReport: { status: "done", summary: "Lint sweep: no findings." } } }));
/** A sub-agent: the line says what it was asked. */
export const SubAgent: Story = story(seed("mc-sub", "working", { name: "Thor", payload: { spawnedBy: "t-x", task: "Add the email and password endpoints", title: "Sign-in endpoints" } }));
/** The Decider keeps its scale. */
export const Decider: Story = story(seed("mc-decider", "ready", { name: "Decider", payload: { title: "Decider", decider: true } }));
/** Long name and line: both cut. */
export const LongText: Story = story(seed("mc-long", "working", { name: "Nehemia the very thorough end-to-end tester", payload: { title: LONG_TEXT } }));
/** A check of the project is off for it: a small mark, the whole line in its hint. */
export const ACheckIsOff: Story = story(seed("mc-without", "working", { payload: { wentWithout: 'hook "PreToolUse (Bash)" (may refuse a call), skill "review"', withoutRefuses: true } }));
