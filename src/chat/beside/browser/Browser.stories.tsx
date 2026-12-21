import type { Meta, StoryObj } from "@storybook/react-vite";
import { useEffect } from "react";
import { userEvent, waitFor, within } from "storybook/test";
import { browserScene, phoneViewport, TABS, webTab, type BrowserScene } from "@sb/fixtures/browser";
import { shownOf, useStoryChat, WORKING } from "@sb/fixtures/chat";
import { ChatView } from "../../ChatView";
import { besideStore } from "../besideStore";
import { BesideButtons, ChatBeside, useOpenPane } from "../ChatBeside";

function Beside({ width = 1320, height = 780 }: { width?: number; height?: number }) {
  const { shown, actions } = useStoryChat(shownOf({ name: "Quill", rows: WORKING, phase: "running" }));
  const pane = useOpenPane();
  useEffect(() => besideStore.setState({ pane: "browser", turn: null }), []);
  return (
    <div style={{ width, height }}>
      <ChatView
        agent="claude"
        title="Release checklist"
        state={{ dot: "working", label: "Working" }}
        folder="example-project"
        shown={shown}
        actions={actions}
        details={{ steps: [] }}
        onShowOnCanvas={() => {}}
        tools={<BesideButtons />}
        beside={pane && <ChatBeside nodeId="quill" pane={pane} />}
      />
    </div>
  );
}

const meta = {
  title: "Chat/Browser beside a chat",
  component: Beside,
  parameters: { docs: { story: { height: "820px" } } },
} satisfies Meta<typeof Beside>;

export default meta;
type Story = StoryObj<typeof meta>;

const on = (scene: BrowserScene = {}): Pick<Story, "beforeEach"> => ({ beforeEach: () => browserScene(scene) });

/** A page the person holds; agents are not let in. */
export const APage: Story = { ...on() };
/** Agents may use the browser in this project. */
export const AgentsLetIn: Story = { ...on({ agents: true }) };
/** At a phone's size, with the size in figures and the way to turn it. */
export const PhoneSize: Story = { ...on({ tabs: [webTab("a", "Release checklist", "http://localhost:5173/", { viewport: phoneViewport })] }) };
/** The agent holds the tab; one it asks to have seen is marked. */
export const AgentUsingTheTab: Story = {
  ...on({ agents: true, controller: "agent", tabs: [TABS[0]], later: [TABS[0], webTab("b", "Sign in", "https://example.com/signin", { reveal: true, automationOwner: "agent" })] }),
};
/** The first start, the browser not on this PC yet. */
export const FirstDownload: Story = {
  ...on({ starting: true }),
  play: async ({ canvasElement }) => {
    await waitFor(() => within(canvasElement).getByText(/128 MB/), { timeout: 8000 });
  },
};
export const NotConnected: Story = { ...on({ link: { phase: "blocked", error: "engine-owned: another window holds the engine" } }) };
export const NoTabYet: Story = { ...on({ tabs: [] }) };
/** The switch's question, the rules first. */
export const LettingAgentsIn: Story = {
  ...on(),
  play: async ({ canvasElement }) => {
    await userEvent.click(await waitFor(() => within(canvasElement).getByRole("button", { name: "Let them…" })));
  },
};
export const APageAsks: Story = { ...on({ dialog: { type: "confirm", message: "Delete this task? It cannot be undone.", defaultValue: "", dialogId: "d1" } }) };
export const AFileOffered: Story = { ...on({ download: { fileName: "release-notes.pdf", sizeBytes: 1_254_000, url: "made" } }) };
export const Narrow: Story = { args: { width: 460, height: 760 }, ...on({ agents: true }) };
