import { useEffect, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { ChevronDown, MessageCirclePlus, Plus, SquareDashedMousePointer, SquareTerminal } from "lucide-react";
import { PanelTabs, PanelTabsList, PanelTabsTrigger } from "@/components/PanelTabs";
import { SplitHandle } from "@/components/SplitHandle";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { useSplitSize } from "@/lib/split";
import { dockedStore } from "@/nodes/terminal/dockedTerminal";
import { createFitScheduler } from "@/nodes/terminal/fitScheduler";
import { TERMINAL_BODY } from "@/nodes/terminal/frame";
import { focusTerminal, layoutTerminal, mountTerminal, terminalSelection, unmountTerminal, xtermOf } from "@/nodes/terminal/registry";
import { ResumeCard } from "@/nodes/terminal/ResumeCard";
import { IconButton } from "@/shell/buttons";
import { nodesStore, terminalOf, useNodes } from "@/store/nodes";
import { useTerminalStatus } from "@/store/terminalStatus";
import { workspacesBeside } from "@/store/places";
import { useWorkspaces } from "@/store/workspaces";
import { showOnCanvas } from "../chatViewStore";
import { addToChat } from "./addToChat";
import { dockStore, openFirstFor, openTerminalFor, terminalsIn, toggleDock, useDock } from "./dock";
import { chatTerminalMessages } from "./messages";

/** The terminals' height is the person's to set (`SplitHandle` on the dock's top edge), kept under this name. */
export const DOCK_SPLIT = "chat-dock";
/** The least the terminals keep: their head and a few lines. */
const DOCK_MIN = 160;
/** What the chat above them keeps: its head, a few messages and its field. */
const CHAT_KEEPS = 240;

/** What the dock is now and may be, in the room its parent gives: never so tall that the chat above is gone. */
export function dockRoom(dock: HTMLElement | null) {
  const room = dock?.parentElement?.clientHeight ?? 0;
  return { size: dock?.getBoundingClientRect().height ?? DOCK_MIN, min: DOCK_MIN, max: Math.max(DOCK_MIN, room - CHAT_KEEPS) };
}

/** The plain terminals of the chat's folder, on the canvases of the chat's own project: the window may show another. */
function useTerminalsIn(chatId: string, folder: string) {
  const nodes = useNodes((s) => s.nodes);
  const isClosed = useNodes((s) => s.isClosed);
  const canvasId = nodes[chatId]?.workspaceId;
  const workspaces = useWorkspaces(useShallow(() => (canvasId ? workspacesBeside(canvasId) : [])));
  return useMemo(() => terminalsIn(folder, { nodes, isClosed, workspaces }), [folder, nodes, isClosed, workspaces]);
}

/** The button of the chat view's head that shows and hides them. */
export function DockButton({ chatId, folder }: { chatId: string; folder: string }) {
  const t = useMessages(chatTerminalMessages);
  const open = useDock((s) => s.open);
  const none = useTerminalsIn(chatId, folder).length === 0;
  return (
    <IconButton label={t.open} aria-expanded={open} data-dock-button="" onClick={() => toggleDock(chatId, none)}>
      <SquareTerminal />
    </IconButton>
  );
}

/**
 * The plain terminals that work in the chat's folder, under the chat: the same terminals as on the canvas, one of them
 * shown here. Hiding them stops nothing. What is selected in one goes to this chat's message in a click.
 */
export function ChatDock({ chatId, name, folder }: { chatId: string; name: string; folder: string }) {
  const t = useMessages(chatTerminalMessages);
  const wanted = useDock((s) => s.nodeId);
  const making = useDock((s) => s.making);
  const list = useTerminalsIn(chatId, folder);
  const shown = (list.find(({ nodeId }) => nodeId === wanted) ?? (making ? undefined : list[0]))?.nodeId;
  const dock = useRef<HTMLElement>(null);
  const height = useSplitSize(DOCK_SPLIT);
  return (
    <section
      ref={dock}
      data-chat-dock=""
      aria-label={t.title}
      style={height === null ? undefined : { height }}
      className={`relative flex max-h-[80%] min-h-40 shrink-0 flex-col border-t border-dp-line ${height === null ? "h-[40%]" : ""}`}
    >
      <SplitHandle splitKey={DOCK_SPLIT} axis="y" grow={-1} label={t.resize} measure={() => dockRoom(dock.current)} className="-top-1" />
      <PanelTabs value={shown ?? ""} onValueChange={(nodeId) => dockStore.setState({ nodeId })} className="min-h-0 flex-1">
        <header className="flex h-10 shrink-0 items-center gap-2 border-b border-dp-line pr-2 pl-3">
          <h3 className="shrink-0 text-(length:--text-ui) font-medium text-dp-text">{t.title}</h3>
          <span className="hidden shrink-0 text-xs text-dp-text-2 @3xl/view:inline">{t.where}</span>
          <PanelTabsList aria-label={t.tabs} className="min-w-0 overflow-x-auto">
            {list.map(({ nodeId, payload }) => (
              <PanelTabsTrigger key={nodeId} value={nodeId} onPointerUp={() => dockStore.setState({ nodeId, asked: true })}>
                {payload.name || payload.title}
              </PanelTabsTrigger>
            ))}
          </PanelTabsList>
          <span className="ml-auto flex shrink-0 items-center gap-1">
            {shown && <AddSelection key={shown} from={shown} chatId={chatId} name={name} />}
            <IconButton label={t.another} onClick={() => void openTerminalFor(chatId)}>
              <Plus />
            </IconButton>
            {shown && (
              <IconButton label={t.onCanvas} onClick={() => showOnCanvas(shown)}>
                <SquareDashedMousePointer />
              </IconButton>
            )}
            <IconButton
              label={t.hide}
              onClick={() => {
                dockStore.setState({ open: false });
                document.querySelector<HTMLElement>("[data-dock-button]")?.focus();
              }}
            >
              <ChevronDown />
            </IconButton>
          </span>
        </header>
        {shown ? (
          <Screen key={shown} nodeId={shown} />
        ) : making ? null : (
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3">
            <p className="text-(length:--text-ui) text-dp-text-2">{t.none}</p>
            <Button type="button" size="sm" variant="outline" onClick={() => void openFirstFor(chatId)}>
              {t.openOne}
            </Button>
          </div>
        )}
      </PanelTabs>
    </section>
  );
}

/** The terminal's one screen, here while this is mounted; its node takes it back after. Never scaled: no canvas zoom here. */
function Screen({ nodeId }: { nodeId: string }) {
  const host = useRef<HTMLDivElement>(null);
  const payload = useNodes((s) => terminalOf(s.nodes[nodeId]));
  const status = useTerminalStatus(nodeId);
  useEffect(() => {
    const element = host.current;
    const session = terminalOf(nodesStore.getState().nodes[nodeId]);
    if (!element || !session) return;
    dockedStore.setState({ nodeId });
    mountTerminal(nodeId, element, session, 1);
    const fit = createFitScheduler(() => layoutTerminal(nodeId, element, 1));
    const observer = new ResizeObserver(fit.schedule);
    observer.observe(element);
    return () => {
      observer.disconnect();
      fit.cancel();
      unmountTerminal(nodeId, element);
      // Another tab's screen may have taken the place already.
      if (dockedStore.getState().nodeId === nodeId) dockedStore.setState({ nodeId: null });
    };
  }, [nodeId]);
  const asked = useDock((s) => s.asked);
  useEffect(() => {
    if (!asked) return;
    dockStore.setState({ asked: false });
    focusTerminal(nodeId);
  }, [asked, nodeId]);
  return (
    <div data-terminal-body="" className={`${TERMINAL_BODY} bg-dp-terminal`}>
      <div ref={host} data-dock-host={nodeId} className="relative h-full w-full overflow-hidden" />
      {payload && <ResumeCard nodeId={nodeId} payload={payload} status={status} />}
    </div>
  );
}

/** Once text is selected in the terminal, the way into this chat's message. */
function AddSelection({ from, chatId, name }: { from: string; chatId: string; name: string }) {
  const t = useMessages(chatTerminalMessages);
  const [any, setAny] = useState(false);
  useEffect(() => {
    // The screen beside this is mounted by now: a child's effect runs before its parent's, a sibling's in order.
    let stop: { dispose: () => void } | undefined;
    const follow = setTimeout(() => {
      const term = xtermOf(from);
      setAny(term?.hasSelection() ?? false);
      stop = term?.onSelectionChange(() => setAny(term.hasSelection()));
    });
    return () => {
      clearTimeout(follow);
      stop?.dispose();
    };
  }, [from]);
  if (!any) return null;
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      data-add-selection=""
      onClick={() => {
        addToChat(chatId, terminalSelection(from));
        xtermOf(from)?.clearSelection();
        document.querySelector<HTMLElement>("[data-chat-view] [data-chat-field]")?.focus();
      }}
    >
      <MessageCirclePlus aria-hidden />
      {t.add(name)}
    </Button>
  );
}
