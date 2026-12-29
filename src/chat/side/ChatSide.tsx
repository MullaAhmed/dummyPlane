import { useRef, type ReactNode } from "react";
import { Maximize2, Minimize2, X } from "lucide-react";
import { PanelTabs, PanelTabsContent, PanelTabsList, PanelTabsTrigger } from "@/components/PanelTabs";
import { SplitHandle } from "@/components/SplitHandle";
import { useMessages } from "@/i18n";
import { setSplit, useSplitSize } from "@/lib/split";
import { IconButton } from "@/shell/buttons";
import { BoardTab } from "./BoardTab";
import { EditTab } from "./EditTab";
import { chatSideMessages } from "./messages";
import { NotesTab } from "./NotesTab";
import { leastWidth, SIDE_SPLIT, SIDE_WIDE, SIDE_WIDTH, type Side, type SideTab } from "./sideStore";
import { StepsTab } from "./StepsTab";

/** What the conversation keeps while the panel is widened. */
const CHAT_MIN = 420;

/**
 * What the canvas shows around the agent, beside its conversation: its notes, its steps, the boards wired to it, and its Edit panel. A pane
 * of dummyPlane's own beside the Chat view, so that it is the same over the chat page and over the app's own chat.
 */
export function ChatSide({ nodeId, side }: { nodeId: string | null; side: Side }) {
  const t = useMessages(chatSideMessages);
  const pane = useRef<HTMLElement>(null);
  const least = leastWidth(side.tab);
  const width = Math.min(Math.max(useSplitSize(SIDE_SPLIT) ?? SIDE_WIDTH, least), side.most);
  // The width it had before it was widened: what the button gives back.
  const before = useRef<number | null>(null);
  if (nodeId === null || side.tab === null) return null;
  const wide = Math.min(SIDE_WIDE, side.most);
  const widened = width >= Math.min(wide, SIDE_WIDE * 0.75) && width > SIDE_WIDTH;
  // Only where it gains a column at least; and wherever it is wide, the way back.
  const canWiden = side.tab === "board" && wide - width >= 200;
  const widen = () => {
    if (!widened) before.current = width;
    setSplit(SIDE_SPLIT, widened ? before.current : wide);
    if (widened) before.current = null;
  };
  const page = (tab: SideTab, body: ReactNode) => (
    <PanelTabsContent value={tab} className="flex-1">
      {body}
    </PanelTabsContent>
  );
  return (
    <aside ref={pane} data-chat-side={side.tab} aria-label={t.title} style={{ width }} className="relative flex max-w-[70%] shrink-0 flex-col">
      <SplitHandle
        splitKey={SIDE_SPLIT}
        axis="x"
        grow={-1}
        label={t.resize}
        measure={() => ({ size: pane.current?.getBoundingClientRect().width ?? SIDE_WIDTH, min: least, max: Math.max(least, Math.min(side.most, (pane.current?.parentElement?.clientWidth ?? 0) - CHAT_MIN)) })}
        className="-left-1.5 z-10"
      />
      <PanelTabs value={side.tab} onValueChange={(tab) => side.show(tab as SideTab)} className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {/* 44px, as the list's head beside the page: their hairlines run on from the chat header's. */}
        <header className="flex h-11 shrink-0 items-center gap-1 border-b border-dp-line pr-2 pl-3">
          <PanelTabsList bar={44}>
            {(["notes", "steps", "board", "edit"] as const).map((tab) => (
              <PanelTabsTrigger key={tab} value={tab}>
                {t.tabs[tab]}
              </PanelTabsTrigger>
            ))}
          </PanelTabsList>
          <span className="ml-auto flex shrink-0 items-center">
            {(widened || canWiden) && (
              <IconButton label={widened ? t.narrow : t.widen} data-side-widen="" aria-pressed={widened} onClick={widen}>
                {widened ? <Minimize2 /> : <Maximize2 />}
              </IconButton>
            )}
            <IconButton label={t.close} onClick={side.close}>
              <X />
            </IconButton>
          </span>
        </header>
        {page("notes", <NotesTab key={nodeId} nodeId={nodeId} />)}
        {page("steps", <StepsTab nodeId={nodeId} />)}
        {page("board", <BoardTab key={nodeId} nodeId={nodeId} />)}
        {page("edit", <EditTab key={nodeId} nodeId={nodeId} />)}
      </PanelTabs>
    </aside>
  );
}
