import type { Meta, StoryObj } from "@storybook/react-vite";
import { EXAMPLE_AGENTS, EXAMPLE_GROUPS, exampleWorld, ipcError, withFixtures, type Fixtures } from "@sb/fixtures";
import { chatPayload } from "@sb/fixtures/chat";
import { rawChats } from "@sb/fixtures/chatList";
import { holdStatus, nodeRecord, screenBytes, seedRecords } from "@sb/fixtures/nodes";
import { SHELL_WORKSPACES, seedUsage } from "@sb/fixtures/shell";
import { agentsPanelStore } from "@/agents/agentsPanelState";
import { createNodeElement } from "@/canvas/nodeElement";
import { chatViewStore } from "@/chat/chatViewStore";
import { dockStore } from "@/chat/terminal/dock";
import { chatAgentState, reflectChat } from "@/engine/agentState";
import { chatStore } from "@/engine/chatStore";
import stream from "@/engine/fixtures/thread-stream.json";
import { applyItem, emptyChat } from "@/engine/reducer";
import { shellStore } from "@/engine/roster";
import { setLivePtys, xtermOf } from "@/nodes/terminal/registry";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspacesStore } from "@/store/workspaces";
import { requestUi } from "@/commands/uiRequests";
import { userEvent, waitFor } from "storybook/test";
import { ProjectView } from "./ProjectView";

/** A canvas holding `ids` as terminal nodes, side by side, the view at 75 % on them. */
function canvasOf(ids: string[], gap = 640) {
  const elements = ids.map((id, i) => ({ ...createNodeElement("terminal", { x: 420 + i * gap, y: 420 }), id, link: `dummyplane://terminal/${id}` }));
  return { elementsJson: JSON.stringify(elements), appStateJson: JSON.stringify({ scrollX: 40, scrollY: 40, zoom: { value: 0.75 } }), files: [], nodes: [] };
}

/** What the view asks of the window, of git and of the canvas's saves, beside each story's own answers. */
const QUIET = { "plugin:window|is_maximized": false, save_scene: null, git_worktree: null, pty_resize: null };

const view = (patch: Fixtures = {}) => withFixtures({ ...exampleWorld(), ...patch, ipc: { ...QUIET, ...patch.ipc } });

const meta = {
  title: "Shell/ProjectView",
  component: ProjectView,
  // The whole window: it brings its own ground, bar and rails.
  parameters: { ground: "none", docs: { story: { height: "800px" } } },
} satisfies Meta<typeof ProjectView>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A project open on an empty canvas: the floating bar with its tabs, the rails, the Agents dropdown, the command bar, the zoom. */
export const EmptyCanvas: Story = {
  parameters: view({ agents: [], groups: [], ipc: { git_status: { branch: "main", changed: 7 } }, apply: () => seedUsage() }),
};

/** With two agents' terminals on the canvas, one of them waiting (its notice bottom left). */
export const WithAgents: Story = {
  parameters: view({
    agents: EXAMPLE_AGENTS.slice(0, 2).map(({ group: _group, ...agent }) => agent),
    groups: [],
    ipc: { load_workspace: canvasOf(["t-hulk", "t-thor"]), git_status: { branch: "main", changed: 2 } },
    apply: () => {
      // What the app's start learns from Rust after a reload: these processes run, their terminals re-attach to them.
      setLivePtys(["t-hulk", "t-thor"]);
      seedUsage();
    },
  }),
};

/** A terminal's menu, open over its own dark screen. */
export const MenuOverTerminal: Story = {
  parameters: WithAgents.parameters,
  play: async () => {
    const trigger = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-terminal="t-hulk"] [data-slot="dropdown-menu-trigger"]');
      if (!found) throw new Error("no menu yet");
      return found;
    });
    await userEvent.click(trigger);
  },
};

/** A group of three agents' terminals. */
const grouped = () => {
  const ids = ["t-hulk", "t-thor", "t-storm"];
  const agents = EXAMPLE_AGENTS.filter((a) => ids.includes(a.id));
  const scene = canvasOf(ids);
  const frame = { ...createNodeElement("terminal", { x: 100, y: 180 }), id: "g-signin", type: "frame", name: "Sign-in rework", link: null, width: 1960, height: 540, customData: { dummyplane: { kind: "group", role: "backend", pantheon: "marvel" } } };
  const elements = [...(JSON.parse(scene.elementsJson) as object[]).map((e) => ({ ...e, frameId: "g-signin" })), frame];
  return { agents, scene: { ...scene, elementsJson: JSON.stringify(elements), appStateJson: JSON.stringify({ scrollX: 80, scrollY: 140, zoom: { value: 0.5 } }) }, ids };
};

/** Over a picture: the floating bar, the capsule rails, the Agents dropdown, a group's frost and its terminals', all glass. */
export const OverPicture: Story = {
  globals: { ground: "aurora" },
  parameters: view({
    agents: grouped().agents,
    groups: EXAMPLE_GROUPS.slice(0, 1),
    workspaces: SHELL_WORKSPACES,
    ipc: { load_workspace: grouped().scene, git_status: { branch: "main", changed: 2 }, get_scrollback: () => screenBytes() },
    apply: () => {
      setLivePtys(grouped().ids);
      seedUsage();
    },
  }),
};

/** Two chats recorded with the engine, which no story reaches: one that asks to write a file, one that is done. */
const chats = (open: boolean) => () => {
  const items = stream as { sequence?: number; snapshotSequence?: number }[];
  const upTo = (last: number) => items.filter((item) => (item.sequence ?? item.snapshotSequence ?? 0) <= last).reduce(applyItem, emptyChat) as typeof emptyChat;
  const held = { "chat-quill": upTo(42), "chat-storm": upTo(Infinity) };
  const steps = [
    { title: "Find the loop", state: "fait" as const },
    { title: "Fix the guard", state: "en_cours" as const },
    { title: "Report", state: "a_venir" as const },
  ];
  seedRecords({ "chat-quill": nodeRecord("terminal", { ...chatPayload("Quill", "claude-sonnet-5-5"), steps }), "chat-storm": nodeRecord("terminal", chatPayload("Storm", "claude-haiku-5-5")) });
  for (const [id, chat] of Object.entries(held)) {
    chatStore.getState().update(id, () => chat);
    chatStore.getState().setLink(id, { state: "ready" });
    reflectChat(id, chatAgentState({ state: "ready" }, chat));
  }
  const keep = chatStore.getState().setLink;
  chatStore.setState({ setLink: (id, link) => (id in held ? undefined : keep(id, link)) });
  const threadOf = (name: string, model: string) => chatPayload(name, model).engine!.threadId;
  const records = rawChats("engine-project", { t3: threadOf("Quill", "claude-sonnet-5-5"), t8: threadOf("Storm", "claude-haiku-5-5") });
  shellStore.setState(({ shell }) => ({ shell: { ...shell, sequence: 1, records, projects: { "engine-project": { id: "engine-project", title: "example-project", workspaceRoot: "D:/Projects/example-project" } } } }));
  chatViewStore.setState({ open, nodeId: "chat-quill" });
  // What the app does as the view opens (installPanelFold, which no story runs): its list stands in the panel's place.
  if (open) agentsPanelStore.setState({ open: false });
  seedUsage();
};

/** The canvas with two chats on it, and the switch to the chat view in the bar. */
export const ChatsOnCanvas: Story = {
  parameters: view({ agents: [], groups: [], ipc: { load_workspace: canvasOf(["chat-quill", "chat-storm"], 760), git_status: { branch: "main", changed: 2 } }, apply: chats(false) }),
};

/** The same chat, full size, over the canvas. */
export const ChatViewOpen: Story = {
  parameters: view({ agents: [], groups: [], ipc: { load_workspace: canvasOf(["chat-quill", "chat-storm"], 760), git_status: { branch: "main", changed: 2 } }, apply: chats(true) }),
};

/** What a plain terminal printed: a test run that fails. */
const TEST_RUN = [
  "\x1b[32mexample-project\x1b[0m $ pnpm vitest tests/total.test.ts",
  "",
  " \x1b[32m✓\x1b[0m one line \x1b[2m2 ms\x1b[0m",
  " \x1b[32m✓\x1b[0m two lines \x1b[2m1 ms\x1b[0m",
  " \x1b[31m×\x1b[0m three lines, one discounted \x1b[2m4 ms\x1b[0m",
  "",
  "AssertionError: expected 30.01 to be 30",
  "  tests/total.test.ts:41:22",
  "",
  "\x1b[32mexample-project\x1b[0m $ ",
].join("\r\n");

const plain = (name: string) => nodeRecord("terminal", { agent: "shell", name, title: "Terminal · example-project", cwd: chatPayload("Quill", "claude-sonnet-5-5").cwd, shell: "gitbash", command: "" } as never);

const withTerminals = (extra: () => void = () => undefined): Fixtures => ({
  agents: [],
  groups: [],
  ipc: { load_workspace: canvasOf(["chat-quill", "t-gale", "t-reef"], 760), git_status: { branch: "main", changed: 2 }, get_scrollback: () => [...new TextEncoder().encode(TEST_RUN)] },
  apply: () => {
    chats(true)();
    seedRecords({ "t-gale": plain("Gale"), "t-reef": plain("Reef") });
    for (const id of ["t-gale", "t-reef"]) terminalStatusStore.getState().set(id, { state: "running" });
    holdStatus(["t-gale", "t-reef"]);
    extra();
  },
});

/** The plain terminals of the chat's folder, under the chat; two lines selected in the one shown. */
export const TerminalUnderChat: Story = {
  parameters: view(withTerminals(() => dockStore.setState({ open: true, nodeId: "t-gale", asked: false }))),
  play: async () => {
    const term = await waitFor(() => {
      const found = xtermOf("t-gale");
      if (!found || found.buffer.active.length === 0 || !found.buffer.active.getLine(6)?.translateToString().includes("AssertionError")) throw new Error("nothing printed yet");
      return found;
    });
    term.select(0, 6, term.cols + 27);
  },
};

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
const printed = (id: string) =>
  waitFor(() => {
    const found = xtermOf(id);
    if (!found?.buffer.active.getLine(6)?.translateToString().includes("AssertionError")) throw new Error("nothing printed yet");
    return found;
  });

/** Back to the canvas: the terminal that stood under the chat stands in its node again, with all it printed. */
export const TerminalBackOnCanvas: Story = {
  parameters: view(withTerminals(() => dockStore.setState({ open: true, nodeId: "t-gale", asked: false }))),
  play: async () => {
    await printed("t-gale");
    await pause(400);
    chatViewStore.setState({ open: false });
    await pause(800);
  },
};

/** From one terminal to the other and back, under the chat: each shows its own. */
export const TerminalsSwitched: Story = {
  parameters: view(withTerminals(() => dockStore.setState({ open: true, nodeId: "t-gale", asked: false }))),
  play: async () => {
    await printed("t-gale");
    for (const nodeId of ["t-reef", "t-gale", "t-reef"]) {
      dockStore.setState({ nodeId });
      await pause(400);
    }
    xtermOf("t-reef")?.write("# this one is Reef");
    await pause(400);
  },
};

/** The same chat with no terminal in its folder. */
export const NoTerminalUnderChat: Story = {
  parameters: view({ ...withTerminals(), ipc: { load_workspace: canvasOf(["chat-quill", "chat-storm"], 760), git_status: { branch: "main", changed: 2 } }, apply: () => { chats(true)(); dockStore.setState({ open: true, nodeId: null, asked: false }); } }),
};

/** "Add to a chat" from a terminal on the canvas: the chats it can go to. */
export const AddToAChat: Story = {
  parameters: view(withTerminals(() => { chatViewStore.setState({ open: false }); seedRecords({}); })),
  play: async () => {
    await new Promise((done) => setTimeout(done, 800));
    requestUi({ kind: "addToChat", text: "AssertionError: expected 30.01 to be 30\n  tests/total.test.ts:41:22", at: { x: 760, y: 330 } });
  },
};

/** While the workspaces are read. */
export const Loading: Story = {
  parameters: view({ apply: () => workspacesStore.setState({ status: "loading" }) }),
};

/** The workspaces could not be read. */
export const LoadFailed: Story = {
  parameters: view({ apply: () => workspacesStore.setState({ status: "error", error: ipcError("io", "database is locked").message }) }),
};
