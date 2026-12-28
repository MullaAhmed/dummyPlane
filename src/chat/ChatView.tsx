import { useRef, type CSSProperties, type ReactNode, type RefObject } from "react";
import { SquareDashedMousePointer } from "lucide-react";
import { AGENTS } from "@/agents/catalog";
import { DropVeil } from "@/components/DropVeil";
import { SplitHandle } from "@/components/SplitHandle";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import type { Worktree } from "@/ipc/git";
import type { AgentId } from "@/ipc/pty";
import { useSplitSize } from "@/lib/split";
import { cn } from "@/lib/utils";
import { StatusDot, type DotState } from "@/nodes/terminal/StatusDot";
import { WorktreeFact } from "@/nodes/terminal/WorktreeFact";
import { ChatBody } from "./ChatBody";
import { chatMessages } from "./messages";
import type { ChatActions, ChatShown } from "./shown";

interface Props {
  agent: AgentId;
  state: { dot: DotState; label: string };
  folder?: string;
  /** The worktree it works in: named in the folder's place when it is not the project's own. */
  worktree?: Worktree | null;
  shown: ChatShown;
  actions: ChatActions;
  onShowOnCanvas: () => void;
  fieldRef?: RefObject<HTMLTextAreaElement | null>;
  /** The buttons of the head, before "Show on canvas". */
  tools?: ReactNode;
  /** What the head begins with: the way back to a hidden list, at the edge where the list was. */
  menu?: ReactNode;
  /** Under the head: where the work stands, and the way to what the canvas shows around the agent (`./side`). */
  bar?: ReactNode;
  /** What stands beside the conversation (`./beside`): over it where there is no room for both. */
  beside?: ReactNode;
  /** What stands under both, over the whole width. */
  under?: ReactNode;
}

/**
 * The same chat, full size: the canvas's card and this are two views of one agent. The head says who and where it
 * stands, the conversation keeps a readable column.
 */
export function ChatView({ agent, state, folder, worktree, shown, actions, onShowOnCanvas, fieldRef, tools, menu, bar, beside, under }: Props) {
  const t = useMessages(chatMessages).view;
  const { Icon } = AGENTS[agent];
  const sized = useSplitSize(SIDE_SPLIT);
  const box = useRef<HTMLElement>(null);
  return (
    <section ref={box} data-chat-view="" aria-label={shown.name} className="@container/view relative flex h-full min-h-0 min-w-0 flex-col overflow-hidden">
      <header className="flex h-12 shrink-0 items-center gap-2.5 border-b border-dp-line pr-2 pl-4 has-[>[data-list-toggle]]:pl-2">
        {menu}
        <Icon aria-hidden className="size-4 shrink-0" />
        {/* One name, its agent's (its card's), and one state, the card's word: as the list and the card say them. */}
        <h2 className="min-w-0 truncate text-sm font-medium text-dp-text">{shown.name}</h2>
        <span className="flex shrink-0 items-center gap-1.5 text-xs text-dp-text-2">
          <StatusDot state={state.dot} />
          {state.label}
        </span>
        {worktree?.linked ? (
          <WorktreeFact worktree={worktree} className="hidden min-w-0 truncate text-xs text-dp-text-2 @2xl/view:block" />
        ) : (
          folder && (
            <span title={folder} className="hidden min-w-0 truncate font-mono text-xs text-dp-text-3 @2xl/view:block">
              {folder}
            </span>
          )
        )}
        <span className="ml-auto flex shrink-0 items-center gap-1">
          {tools}
          <Button type="button" size="sm" variant="outline" onClick={onShowOnCanvas}>
            <SquareDashedMousePointer aria-hidden />
            {t.showOnCanvas}
          </Button>
        </span>
      </header>
      {bar}
      <div className="flex min-h-0 flex-1">
        {/* Never unmounted for what stands beside it: what is being written, and the place read, stay. */}
        <div data-chat-column="" className={cn("flex min-h-0 min-w-0 flex-1", beside && "hidden @3xl/view:flex", beside && sized === null && "@3xl/view:flex-none @3xl/view:basis-[42%]")}>
          <ChatBody shown={shown} actions={actions} fieldRef={fieldRef} roomy={!beside} />
        </div>
        {beside && <SideSlot>{beside}</SideSlot>}
      </div>
      {under}
      <DropVeil scope={box} />
    </section>
  );
}

/** What stands beside the conversation is as wide as the person made it. */
const SIDE_SPLIT = "chat-side";
const SIDE_MIN = 240;
/** What the conversation keeps beside it. */
const CHAT_MIN = 320;

/** The slot beside the conversation, with its left edge to drag. Where there is no room for both, the pane takes all of it. */
function SideSlot({ children }: { children: ReactNode }) {
  const t = useMessages(chatMessages).view;
  const slot = useRef<HTMLDivElement>(null);
  const size = useSplitSize(SIDE_SPLIT);
  return (
    <div
      ref={slot}
      style={size === null ? undefined : ({ "--side-w": `${size}px` } as CSSProperties)}
      className={cn(
        "relative flex min-h-0 min-w-0 flex-1",
        size !== null && "@3xl/view:w-(--side-w) @3xl/view:max-w-[75%] @3xl/view:flex-none",
      )}
    >
      <SplitHandle
        splitKey={SIDE_SPLIT}
        axis="x"
        grow={-1}
        label={t.resizeSide}
        measure={() => ({ size: slot.current?.getBoundingClientRect().width ?? SIDE_MIN, min: SIDE_MIN, max: Math.max(SIDE_MIN, (slot.current?.parentElement?.clientWidth ?? 0) - CHAT_MIN) })}
        className="left-0 hidden w-2 @3xl/view:block"
      />
      {children}
    </div>
  );
}
