import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import type { AgentSeed, Fixtures } from "@sb/fixtures";
import { NodeBox, payloadOf } from "@sb/fixtures/nodes";
import { chatStore } from "@/engine/chatStore";
import { emptyChat } from "@/engine/reducer";
import { useActivity } from "@/store/agentActivity";
import { terminalOf, useNodes } from "@/store/nodes";
import { useTerminalStatus } from "@/store/terminalStatus";
import type { TerminalPayload } from "@/nodes/types";
import { AgentViewSwitch } from "./AgentViewSwitch";
import { TerminalHeader } from "./TerminalHeader";

/** A chat: the engine holds its conversation. */
const CHAT: Partial<TerminalPayload> = { title: "Sign-in rework", engine: { threadId: "thread-quill", model: "claude-sonnet-5-5", launched: true } };
/** A chat in terminal view: its engine side aside, its CLI on the same session. */
const ASIDE: Partial<TerminalPayload> = {
  title: "Sign-in rework",
  sessionId: "s-quill",
  underChat: true,
  chatAside: { threadId: "thread-quill", model: "claude-sonnet-5-5", launched: true, sessionId: "s-quill", asideAt: "2026-12-22T14:00:00.000Z" },
};

const seed = (id: string, state: AgentSeed["state"], payload: Partial<TerminalPayload>): AgentSeed => ({ id, name: "Quill", state, ramGb: 1.2, payload });

/** The chat's record as the engine's list would leave it: its first turn under way. */
const working = (id: string) => () =>
  chatStore.setState((s) => ({ chats: { ...s.chats, [id]: { ...emptyChat, launched: true, runs: { r1: { id: "r1", ordinal: 1, status: "running", begun: true } } } } }));
/** At rest: one turn done, nothing waiting. */
const resting = (id: string) => () =>
  chatStore.setState((s) => ({ chats: { ...s.chats, [id]: { ...emptyChat, launched: true, runs: { r1: { id: "r1", ordinal: 1, status: "completed", begun: true } } } } }));

/** The header as the node draws it: its payload, status and activity read from the stores. */
function Live({ nodeId }: { nodeId: string }) {
  const payload = useNodes((s) => terminalOf(s.nodes[nodeId]));
  const status = useTerminalStatus(nodeId);
  const activity = useActivity(nodeId);
  if (!payload) return null;
  return <TerminalHeader nodeId={nodeId} payload={payload} status={status} activity={activity} onDuplicate={() => {}} onClose={() => {}} />;
}

/** Its header in a node's box, with its fixtures; `hover` presses the pointer on the part named, for its hint. */
function story(s: AgentSeed, apply?: () => void, hover?: string) {
  const fixtures: Fixtures = { agents: [s], apply };
  return {
    render: () => (
      <NodeBox width={640} height={96}>
        <Live nodeId={s.id} />
      </NodeBox>
    ),
    parameters: { fixtures, docs: { story: { height: "140px" } } },
    play: hover ? async ({ canvasElement }: { canvasElement: HTMLElement }) => void (await userEvent.hover(within(canvasElement).getByRole("button", { name: hover }))) : undefined,
  } satisfies StoryObj;
}

const meta = {
  title: "Nodes/Terminal/AgentViewSwitch",
  component: AgentViewSwitch,
  args: { nodeId: "avs-default", payload: payloadOf(seed("avs-default", "ready", CHAT)) },
} satisfies Meta<typeof AgentViewSwitch>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A chat at rest: Chat is pressed, Terminal goes to its terminal view. */
export const ChatAtRest: Story = story(seed("avs-rest", "ready", CHAT), resting("avs-rest"));
/** The pointer on Terminal: what it does, in a hint. */
export const ChatAtRestHint: Story = story(seed("avs-rest-hint", "ready", CHAT), resting("avs-rest-hint"), "Terminal");
/** At work: Terminal is greyed, and its hint says why. */
export const GreyedWithReason: Story = story(seed("avs-busy", "working", CHAT), working("avs-busy"), "Terminal");
/** In terminal view, its CLI idle: Terminal is pressed, Chat goes back. */
export const TerminalView: Story = story(seed("avs-terminal", "ready", ASIDE));
/** In terminal view, its CLI at work: Chat is greyed until it rests. */
export const TerminalViewBusy: Story = story(seed("avs-terminal-busy", "working", ASIDE), undefined, "Chat");
/** With Remote Control: it ends when the chat view comes back, said in the hint before it goes. */
export const TerminalViewRemote: Story = story(seed("avs-terminal-remote", "ready", { ...ASIDE, remoteControl: true }), undefined, "Chat");
