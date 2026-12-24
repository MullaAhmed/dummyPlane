import { useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import { PanelTabs, PanelTabsContent, PanelTabsList, PanelTabsTrigger } from "@/components/PanelTabs";
import { SplitHandle } from "@/components/SplitHandle";
import { useMessages } from "@/i18n";
import { useSplitSize } from "@/lib/split";
import { IconButton } from "@/shell/buttons";
import { BoardTab } from "./BoardTab";
import { chatSideMessages } from "./messages";
import { NotesTab } from "./NotesTab";
import { SIDE_MIN, SIDE_SPLIT, SIDE_WIDTH, type Side, type SideTab } from "./sideStore";
import { StepsTab } from "./StepsTab";

/** What the conversation keeps while the panel is widened. */
const CHAT_MIN = 420;

/**
 * What the canvas shows around the agent, beside its conversation: its notes, its steps, the boards wired to it. A pane
 * of dummyPlane's own beside the Chat view, so that it is the same over T3's client and over the app's own chat.
 */
export function ChatSide({ nodeId, side }: { nodeId: string | null; side: Side }) {
  const t = useMessages(chatSideMessages);
  const pane = useRef<HTMLElement>(null);
  const width = useSplitSize(SIDE_SPLIT) ?? SIDE_WIDTH;
  if (nodeId === null || side.tab === null) return null;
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
        measure={() => ({ size: pane.current?.getBoundingClientRect().width ?? SIDE_WIDTH, min: SIDE_MIN, max: Math.max(SIDE_MIN, (pane.current?.parentElement?.clientWidth ?? 0) - CHAT_MIN) })}
        className="-left-3"
      />
      <PanelTabs value={side.tab} onValueChange={(tab) => side.show(tab as SideTab)} className="dp-glass-strong flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl">
        <header className="flex h-12 shrink-0 items-center gap-1 border-b border-dp-line px-2">
          <PanelTabsList>
            {(["notes", "steps", "board"] as const).map((tab) => (
              <PanelTabsTrigger key={tab} value={tab}>
                {t.tabs[tab]}
              </PanelTabsTrigger>
            ))}
          </PanelTabsList>
          <IconButton label={t.close} className="ml-auto" onClick={side.close}>
            <X />
          </IconButton>
        </header>
        {page("notes", <NotesTab key={nodeId} nodeId={nodeId} />)}
        {page("steps", <StepsTab nodeId={nodeId} />)}
        {page("board", <BoardTab key={nodeId} nodeId={nodeId} />)}
      </PanelTabs>
    </aside>
  );
}
