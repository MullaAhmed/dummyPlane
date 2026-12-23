import type { Meta, StoryObj } from "@storybook/react-vite";
import { LONG_TEXT, exampleProjects, withFixtures, type Fixtures } from "@sb/fixtures";
import { NodeBox, exampleMission, holdStatus, nodeRecord, payloadOf, screenBytes, seedRecords } from "@sb/fixtures/nodes";
import { canvasStore } from "@/canvas/canvasStore";
import { chatAgentState, reflectChat } from "@/engine/agentState";
import { chatStore } from "@/engine/chatStore";
import stream from "@/engine/fixtures/thread-stream.json";
import { applyItem, emptyChat } from "@/engine/reducer";
import type { FleetPayload } from "@/nodes/types";
import { agentActivityStore, type AgentActivity } from "@/store/agentActivity";
import { terminalStatusStore, type TerminalStatus } from "@/store/terminalStatus";
import { FleetNode } from "./FleetNode";

const session = (agent: "claude" | "codex" = "claude") => payloadOf({ id: "s", name: "Atlas", agent, state: "ready", payload: { title: "Atlas", sessionId: "00000000-0000-4000-8000-000000000004", role: "orchestrator" as never } });

const TEAM = [
  { id: "t-thor", name: "Thor", state: "working" as const },
  { id: "t-wanda", name: "Wanda", state: "done" as const },
  { id: "t-nehemia", name: "Nehemia", state: "done" as const },
];

/** A Fleet, its session's state held, its mission as given. Each state has its own id. */
function fleet(
  id: string,
  { name = "Atlas", status = { state: "running" } as TerminalStatus, activity = "idle" as AgentActivity["activity"] | null, mission = undefined as FleetPayload["mission"], extra = {} as Fixtures, height = 760, selected = false } = {},
) {
  return {
    render: () => (
      <NodeBox width={640} height={height}>
        <FleetNode nodeId={id} />
      </NodeBox>
    ),
    parameters: withFixtures({
      projects: exampleProjects(),
      // The mission's team, so its panel reads their state.
      agents: !mission ? [] : mission.state === "terminee" ? TEAM.map((agent) => ({ ...agent, state: "done" as const })) : TEAM,
      ...extra,
      ipc: { get_scrollback: () => screenBytes(), ...extra.ipc },
      apply: () => {
        seedRecords({ [id]: nodeRecord("fleet", { name, session: session(), mission }) });
        terminalStatusStore.setState((s) => ({ statuses: { ...s.statuses, [id]: status } }));
        if (activity && status.state === "running") agentActivityStore.setState((s) => ({ activities: { ...s.activities, [id]: { activity, since: Date.now() - 60_000 } } }));
        if (selected) canvasStore.setState((s) => ({ view: { ...s.view, selectedIds: [id] } }));
        holdStatus([id]);
      },
    }),
  };
}

const meta = {
  title: "Nodes/Fleet/FleetNode",
  component: FleetNode,
  args: { nodeId: "fn-new" },
  parameters: { docs: { story: { height: "820px" } } },
} satisfies Meta<typeof FleetNode>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A Fleet whose session the engine runs (`session.engine`), seeded with a conversation: no engine answers in a story. */
function chatFleet(id: string, talked: boolean) {
  const items = stream as { sequence?: number; snapshotSequence?: number }[];
  const chat = talked ? (items.reduce(applyItem, emptyChat) as typeof emptyChat) : emptyChat;
  const engine = { threadId: `thread-${id}`, model: "claude-sonnet-5-6", mode: "asks" as const, ...(talked ? { launched: true as const } : {}) };
  return {
    render: () => (
      <NodeBox width={640} height={760}>
        <FleetNode nodeId={id} />
      </NodeBox>
    ),
    parameters: withFixtures({
      projects: exampleProjects(),
      agents: [],
      apply: () => {
        const own = session();
        delete own.sessionId;
        seedRecords({ [id]: nodeRecord("fleet", { name: "Atlas", session: { ...own, engine } }) });
        const keep = chatStore.getState().setLink;
        chatStore.setState({ setLink: (node, link) => (node === id ? undefined : keep(node, link)) });
        chatStore.getState().update(id, () => chat);
        keep(id, { state: "ready" });
        reflectChat(id, chatAgentState({ state: "ready" }, chat));
      },
    }),
  };
}

/** A new Fleet on Claude: its session a chat, before its first message, and the mission panel asking for a task. */
export const NewFleetChat: Story = chatFleet("fn-chat-new", false);

/** A Fleet's chat after a conversation. */
export const FleetChat: Story = chatFleet("fn-chat", true);

/** A new Fleet: its session, and the mission panel asking for a task. */
export const NewFleet: Story = fleet("fn-new");
/** Its plan, waiting for the user's go-ahead. */
export const Plan: Story = fleet("fn-plan", { mission: exampleMission("plan") });
/** A mission under way: the clock in the header, the team in the panel. */
export const Running: Story = fleet("fn-running", { mission: exampleMission("en_cours"), activity: "working" });
/** Finished: its summary. */
export const Finished: Story = fleet("fn-finished", { mission: exampleMission("terminee") });
/** Stopped by the user. */
export const Stopped: Story = fleet("fn-stoppedmission", { mission: exampleMission("terminee", { stopped: "user" }) });
/** Its session's process stopped: the resume card over the screen. */
export const SessionStopped: Story = fleet("fn-sessionstopped", { status: { state: "stopped" } });
/** Refused for want of dummyPlane's tools. */
export const ToolsUnavailable: Story = fleet("fn-tools", { status: { state: "error", kind: "toolsUnavailable", message: "The dummyPlane tools server did not start." } });
/** The session waits for the user. */
export const Waiting: Story = fleet("fn-waiting", { activity: "waiting" });
/** Selected. */
export const Selected: Story = fleet("fn-selected", { selected: true, height: 560 });
/** A very long name. */
export const LongName: Story = fleet("fn-long", { name: LONG_TEXT, height: 560 });
