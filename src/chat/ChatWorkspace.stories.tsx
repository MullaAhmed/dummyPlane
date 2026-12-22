import type { Meta, StoryObj } from "@storybook/react-vite";
import { exampleWorld, withFixtures, type Fixtures } from "@sb/fixtures";
import { chatPayload } from "@sb/fixtures/chat";
import { rawChats } from "@sb/fixtures/chatList";
import { nodeRecord, seedRecords } from "@sb/fixtures/nodes";
import { seedUsage } from "@sb/fixtures/shell";
import { agentsPanelStore } from "@/agents/agentsPanelState";
import { createNodeElement } from "@/canvas/nodeElement";
import { chatAgentState, reflectChat } from "@/engine/agentState";
import { chatStore } from "@/engine/chatStore";
import stream from "@/engine/fixtures/thread-stream.json";
import { applyItem, emptyChat } from "@/engine/reducer";
import { shellStore } from "@/engine/roster";
import type { TerminalPayload } from "@/nodes/types";
import { ProjectView } from "@/shell/ProjectView";
import { besideStore } from "./beside/besideStore";
import { chatViewStore } from "./chatViewStore";

/*
 * The chat view over the whole window, as the person sees it: the bar, the rails, the list of the project's chats, the
 * conversation and what stands beside it. The engine is not reached: its list and the chats are seeded.
 */

/** A canvas holding `ids` as terminal nodes, side by side. */
function canvasOf(ids: string[], gap = 760) {
  const elements = ids.map((id, i) => ({ ...createNodeElement("terminal", { x: 420 + i * gap, y: 420 }), id, link: `dummyplane://terminal/${id}` }));
  return { elementsJson: JSON.stringify(elements), appStateJson: JSON.stringify({ scrollX: 40, scrollY: 40, zoom: { value: 0.75 } }), files: [], nodes: [] };
}

const QUIET = { "plugin:window|is_maximized": false, save_scene: null, git_worktree: null, pty_resize: null };
const view = (patch: Fixtures = {}) => withFixtures({ ...exampleWorld(), agents: [], groups: [], ...patch, ipc: { ...QUIET, git_status: { branch: "main", changed: 2 }, ...patch.ipc } });

const MODEL = "claude-sonnet-5-5";
/** A chat the person just made: its card's name, the title the app gives it, and no thread in the engine yet. */
const superman = (): TerminalPayload => ({ ...chatPayload("Superman", MODEL), title: "Claude · example-project", engine: { threadId: "thread-superman", model: MODEL, mode: "auto" } });

const PROJECT = { "engine-project": { id: "engine-project", title: "example-project", workspaceRoot: "D:/Projects/example-project" } };

/** Holds the chats' links as seeded: no engine answers in a story. */
function holdLinks(ids: readonly string[]) {
  const keep = chatStore.getState().setLink;
  chatStore.setState({ setLink: (id, link) => (ids.includes(id) ? undefined : keep(id, link)) });
}

/** Superman alone, before its first message: the engine's list is read and has no chat. */
const newChat = () => {
  seedRecords({ "chat-superman": nodeRecord("terminal", superman()) });
  chatStore.getState().update("chat-superman", () => emptyChat);
  chatStore.getState().setLink("chat-superman", { state: "ready" });
  reflectChat("chat-superman", chatAgentState({ state: "ready" }, emptyChat));
  holdLinks(["chat-superman"]);
  shellStore.setState(({ shell }) => ({ shell: { ...shell, sequence: 1, records: {}, projects: PROJECT } }));
  chatViewStore.setState({ open: true, nodeId: "chat-superman" });
  agentsPanelStore.setState({ open: false });
  seedUsage();
};

/** Superman, launched and answered, among the project's other chats; Quill asks to write a file. */
const withChats = (then: () => void = () => undefined) => () => {
  const items = stream as { sequence?: number; snapshotSequence?: number }[];
  const upTo = (last: number) => items.filter((item) => (item.sequence ?? item.snapshotSequence ?? 0) <= last).reduce(applyItem, emptyChat) as typeof emptyChat;
  const held = { "chat-superman": upTo(Infinity), "chat-quill": upTo(42) };
  seedRecords({
    "chat-superman": nodeRecord("terminal", { ...superman(), engine: { threadId: "thread-superman", model: MODEL, mode: "auto", launched: true } }),
    "chat-quill": nodeRecord("terminal", chatPayload("Quill", MODEL)),
  });
  for (const [id, chat] of Object.entries(held)) {
    chatStore.getState().update(id, () => chat);
    chatStore.getState().setLink(id, { state: "ready" });
    reflectChat(id, chatAgentState({ state: "ready" }, chat));
  }
  holdLinks(Object.keys(held));
  const records = rawChats("engine-project", { t3: chatPayload("Quill", MODEL).engine!.threadId }) as Record<string, Record<string, unknown>>;
  const first = Object.values(records)[0];
  records["thread-superman"] = { ...first, id: "thread-superman", title: "Claude · example-project", status: "completed", pendingRuntimeRequest: null, pinnedAt: null, settledOverride: null, snoozedUntil: null, tags: [], group: null };
  shellStore.setState(({ shell }) => ({ shell: { ...shell, sequence: 1, records, projects: PROJECT } }));
  chatViewStore.setState({ open: true, nodeId: "chat-superman" });
  agentsPanelStore.setState({ open: false });
  seedUsage();
  then();
};

const meta = {
  title: "Chat/Workspace",
  component: ProjectView,
  parameters: { ground: "none", docs: { story: { height: "800px" } } },
} satisfies Meta<typeof ProjectView>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A chat just made, before its first message. */
export const NewChat: Story = { parameters: view({ ipc: { load_workspace: canvasOf(["chat-superman"]) }, apply: newChat }) };

/** Superman among the project's chats. */
export const WithChats: Story = { parameters: view({ ipc: { load_workspace: canvasOf(["chat-superman", "chat-quill"]) }, apply: withChats() }) };

/** The list, the conversation and the browser beside it. */
export const ThreeSections: Story = {
  parameters: view({ ipc: { load_workspace: canvasOf(["chat-superman", "chat-quill"]) }, apply: withChats(() => besideStore.setState({ pane: "browser", turn: null })) }),
};

/** The list put away. */
export const ListHidden: Story = {
  parameters: view({ ipc: { load_workspace: canvasOf(["chat-superman", "chat-quill"]) }, apply: withChats(() => chatViewStore.setState({ list: false })) }),
};

/** The Agents panel open beside the chat view. */
export const WithAgentsPanel: Story = {
  parameters: view({ ipc: { load_workspace: canvasOf(["chat-superman", "chat-quill"]) }, apply: withChats(() => agentsPanelStore.setState({ open: true })) }),
};

/** Everything open at once: the list at the left, the conversation, the browser beside it, the Agents panel in its lane. */
export const AllOpen: Story = {
  parameters: view({
    ipc: { load_workspace: canvasOf(["chat-superman", "chat-quill"]) },
    apply: withChats(() => {
      besideStore.setState({ pane: "browser", turn: null });
      agentsPanelStore.setState({ open: true });
    }),
  }),
};
