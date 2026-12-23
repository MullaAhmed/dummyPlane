import type { Meta, StoryObj } from "@storybook/react-vite";
import { examplePresets, exampleProjects, withFixtures, type AgentSeed } from "@sb/fixtures";
import { claudeAnswers } from "@sb/fixtures/canvasPanel";
import { NodeBox, holdStatus, screenBytes } from "@sb/fixtures/nodes";
import { TerminalEdit } from "@/canvas/TerminalEdit";
import { chatStore } from "@/engine/chatStore";
import { emptyChat, type ChatEntry } from "@/engine/reducer";
import { TerminalNode } from "@/nodes/terminal/TerminalNode";
// The canvas's own sheet: on the canvas a node stands inside `.excalidraw`, whose rules reach its fields too.
import "@excalidraw/excalidraw/index.css";

/*
 * A chat's card on the canvas beside a terminal of the same canvas: the same frame (header, foot), its Edit panel, its
 * options menu. The chat is the app's own node, read from the chat store as the engine fills it.
 */

const CHAT = "frame-chat";
const TERMINAL = "frame-terminal";
const at = (run: number, place: number) => ({ run, at: place });

/** "hi", the answer, then the two lines the engine wrote itself, as in the test app. */
const ENTRIES: ChatEntry[] = [
  { kind: "message", id: "m1", role: "user", text: "hi", streaming: false, ...at(1, 0) },
  { kind: "message", id: "m2", role: "assistant", text: "Hi! What would you like to work on in example-project today?", streaming: false, ...at(1, 1) },
  { kind: "notice", id: "n1", type: "system_notice", text: "MCP server plugin:stripe:stripe needs a sign-in", status: "completed", ...at(1, 2) },
  { kind: "notice", id: "n2", type: "system_notice", text: "MCP server plugin:example-docs:docs needs a sign-in", status: "completed", ...at(1, 3) },
];

const terminal: AgentSeed = { id: TERMINAL, name: "Hulk", state: "ready", minutes: 0, ramGb: 0.17, payload: { title: "Sign-in rework", model: "claude-opus-5-6", sessionId: "00000000-0000-4000-8000-000000000001" } };
const chat: AgentSeed = { id: CHAT, name: "Superman", state: "ready", minutes: 0, payload: { title: "Superman", engine: { threadId: "thread-superman", model: "claude-opus-5-6" } } };

const fixtures = () =>
  withFixtures({
    agents: [terminal, chat],
    projects: exampleProjects(),
    presets: examplePresets(),
    ipc: { ...claudeAnswers(), get_scrollback: () => screenBytes() },
    apply: () => {
      holdStatus([TERMINAL, CHAT]);
      chatStore.getState().update(CHAT, () => ({ ...emptyChat, launched: true, entries: ENTRIES }));
      chatStore.getState().setLink(CHAT, { state: "ready" });
      // No engine here: the link keeps the state the story gave it.
      const keep = chatStore.getState().setLink;
      chatStore.setState({ setLink: (id, link) => (id === CHAT ? undefined : keep(id, link)) });
    },
  });

function Scene({ panel = false }: { panel?: boolean }) {
  return (
    // Inside `.excalidraw`, as every node of the canvas: its sheet styles a node's own fields unless they say otherwise.
    <div className="excalidraw flex items-start gap-8 p-6" style={{ minHeight: "100vh" }}>
      <NodeBox width={560} height={440}>
        <TerminalNode nodeId={TERMINAL} />
      </NodeBox>
      <NodeBox width={480} height={560}>
        <TerminalNode nodeId={CHAT} />
      </NodeBox>
      {panel && (
        <div className="dp-glass-strong flex h-[640px] w-84 flex-col overflow-hidden rounded-xl p-4">
          <TerminalEdit nodeId={CHAT} onFold={() => {}} />
        </div>
      )}
    </div>
  );
}

const meta = {
  title: "Chat/Card beside a terminal",
  component: Scene,
  parameters: { layout: "fullscreen", docs: { story: { height: "720px" } }, ...fixtures() },
} satisfies Meta<typeof Scene>;

export default meta;
type Story = StoryObj<typeof meta>;

const chatCard = (root: HTMLElement) => root.querySelector<HTMLElement>(`[data-terminal="${CHAT}"]`);

/** The chat's card and a terminal, side by side: one frame for both. */
export const Beside: Story = {};

/** The chat's Edit panel open: what it runs with, acting on the chat. */
export const EditPanel: Story = { args: { panel: true } };

/** The chat's "⋯": what a chat can be asked besides a message. */
export const OptionsMenu: Story = {
  play: async ({ canvasElement }) => {
    const more = chatCard(canvasElement)?.querySelector<HTMLElement>('header button[aria-label="More actions"]');
    more?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerType: "mouse" }));
    await new Promise((done) => setTimeout(done, 300));
  },
};
