import type { Meta, StoryObj } from "@storybook/react-vite";
import { FINISHED, shownOf, useStoryChat, WORKING } from "@sb/fixtures/chat";
import { HeaderMenu } from "@/nodes/terminal/NodeHeader";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { ChatView } from "./ChatView";
import type { ChatShown } from "./shown";
import type { DotState } from "@/nodes/terminal/StatusDot";

function ViewStory({ chat, dot, label, width = 1180, height = 780 }: { chat?: Partial<ChatShown>; dot: DotState; label: string; width?: number; height?: number }) {
  const { shown, actions } = useStoryChat(shownOf(chat));
  return (
    <div style={{ width, height }}>
      <ChatView
        agent="claude"
        state={{ dot, label }}
        folder="example-project · fix/login-loop"
        shown={shown}
        actions={actions}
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

/** The same chat as the card's, full size. */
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
/** Done. */
export const Finished: Story = {
  args: {
    dot: "done",
    label: "Done",
    chat: { rows: FINISHED },
  },
};
/** A small window: the head keeps what matters. */
export const Small: Story = { args: { width: 640, height: 620, chat: { rows: WORKING, phase: "running" } } };
