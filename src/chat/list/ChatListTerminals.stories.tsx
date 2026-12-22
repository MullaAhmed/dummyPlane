import { useMemo } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { CHATS, LIST_NOW, listActions, listShown } from "@sb/fixtures/chatList";
import type { AgentSeed } from "@sb/fixtures";
import { WORKSPACE_ID } from "@sb/fixtures/names";
import type { Workspace } from "@/store/workspaces";
import { ChatList } from "./ChatList";
import { chatSections, type ChatCardFacts } from "./listView";
import { useTerminalRows } from "./terminalRows";

/** Two terminal agents: Claude at work, Codex waiting on a question. */
const AGENTS: AgentSeed[] = [
  { id: "tl-claude", name: "Quill", state: "working", payload: { title: "Quill", sessionId: "s-quill" } },
  { id: "tl-codex", name: "Atlas", agent: "codex", state: "waiting", message: "Run the migration on the staging database?", payload: { title: "Atlas" } },
];
const WORKSPACES = [{ id: WORKSPACE_ID }] as Workspace[];
const CHAT_CARDS: Record<string, ChatCardFacts> = { t7: { nodeId: "Gamora", name: "Gamora" }, t8: { nodeId: "Nova", name: "Nova" } };
/** Two chats at rest: one unread. */
const TWO = CHATS.filter(({ id }) => id === "t7" || id === "t8");

/** The list as the Chat view draws it: the engine's chats, and the terminal agents of the canvas read from its stores. */
function WithTerminals() {
  const terminals = useTerminalRows(WORKSPACES);
  const shown = useMemo(() => {
    const cards = { ...CHAT_CARDS, ...terminals.cards };
    return listShown({ list: chatSections(TWO, { now: LIST_NOW, openId: "t7", settledShown: 4 }, cards, terminals.rows), openId: "t7" }, [...TWO, ...terminals.rows]);
  }, [terminals]);
  return (
    <div className="h-[420px] w-84">
      <ChatList shown={shown} actions={listActions} />
    </div>
  );
}

const meta = {
  title: "Chat/List/Terminal agents",
  component: ChatList,
  args: { shown: listShown(), actions: listActions },
  parameters: { fixtures: { agents: AGENTS }, docs: { story: { height: "460px" } } },
} satisfies Meta<typeof ChatList>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Two chats and two agents that run in a terminal: each of those says "Terminal" before its state, one working, one waiting. */
export const TwoChatsTwoTerminals: Story = { render: () => <WithTerminals /> };
