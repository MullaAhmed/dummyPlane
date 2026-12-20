import type { Meta, StoryObj } from "@storybook/react-vite";
import { FINISHED, shownOf, useStoryChat, WORKING } from "@sb/fixtures/chat";
import { HeaderMenu } from "@/nodes/terminal/NodeHeader";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { ChatView, type ChatDetails } from "./ChatView";
import type { ChatShown } from "./shown";
import type { DotState } from "@/nodes/terminal/StatusDot";

const DETAILS: ChatDetails = {
  steps: [
    { title: "Find the loop", state: "fait" },
    { title: "Fix the guard", state: "fait" },
    { title: "Test it", state: "en_cours" },
    { title: "Report", state: "a_venir" },
  ],
  card: { title: "Fix login", column: "In progress", board: "Sprint board" },
};

function ViewStory({ chat, dot, label, details = DETAILS, width = 1180, height = 780 }: { chat?: Partial<ChatShown>; dot: DotState; label: string; details?: ChatDetails; width?: number; height?: number }) {
  const { shown, actions } = useStoryChat(shownOf(chat));
  return (
    <div style={{ width, height }}>
      <ChatView
        agent="claude"
        state={{ dot, label }}
        folder="example-project · fix/login-loop"
        shown={shown}
        actions={actions}
        details={details}
        onShowOnCanvas={() => console.info("chat: show on canvas")}
        menu={
          <HeaderMenu label="More">
            <DropdownMenuItem>Rename</DropdownMenuItem>
          </HeaderMenu>
        }
      />
    </div>
  );
}

const meta = {
  title: "Chat/Chat view",
  component: ViewStory,
  args: { dot: "working", label: "Working" },
  parameters: { docs: { story: { height: "820px" } } },
} satisfies Meta<typeof ViewStory>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The same chat as the card's, full size: its steps and its board card beside it. */
export const Working: Story = { args: { chat: { rows: WORKING, phase: "running" } } };
/** It waits for an answer. */
export const Waiting: Story = {
  args: {
    dot: "waiting",
    label: "Waiting",
    chat: {
      rows: WORKING.slice(0, 3),
      phase: "running",
      approvals: [
        { id: "r1", kind: "command", text: "pnpm vitest run src/payments", cut: false, hidden: [] },
        { id: "r2", kind: "command", text: "git status", cut: false, hidden: [] },
      ],
    },
  },
};
/** Done, with its report. */
export const Finished: Story = {
  args: {
    dot: "done",
    label: "Done",
    chat: { rows: FINISHED },
    details: { steps: DETAILS.steps.map((s) => ({ ...s, state: "fait" })), card: { title: "Fix login", column: "Done", board: "Sprint board" }, report: { word: "Done", summary: "The sign-in loop is fixed; 42 tests pass." } },
  },
};
/** A small window: the conversation keeps the room, the details leave. */
export const Small: Story = { args: { width: 640, height: 620, chat: { rows: WORKING, phase: "running" } } };
