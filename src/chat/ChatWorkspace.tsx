import { useEffect, useRef, useState, type ReactNode } from "react";
import { PanelLeft, Plus } from "lucide-react";
import { AGENTS } from "@/agents/catalog";
import { terminalOfElement } from "@/canvas/keyboardFocus";
import { openChat } from "@/engine/chatSession";
import { isEngineNode, threadOfPayload } from "@/engine/nodes";
import { AgentViewSwitch, hasTwoViews } from "@/nodes/terminal/AgentViewSwitch";
import { SplitHandle } from "@/components/SplitHandle";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { useSplitSize } from "@/lib/split";
import { RamChip } from "@/nodes/terminal/RamChip";
import { DOT_OF_TONE } from "@/nodes/terminal/StatusDot";
import { useWorktree, workplaceOf } from "@/nodes/terminal/worktree";
import type { TerminalPayload } from "@/nodes/types";
import { IconButton } from "@/shell/buttons";
import { useLaneOccupied, useWindowWidth } from "@/shell/lane";
import { FLOAT_INSET, LANE_TOP, LANE_WIDTH, workArea } from "@/shell/layout";
import { terminalOf, useNodes } from "@/store/nodes";
import { BesideButtons, ChatBeside, useOpenPane } from "./beside/ChatBeside";
import { ChatView } from "./ChatView";
import { askFresh } from "@/worktrees/fresh/freshStore";
import { chatViewStore, closeChatView, openChatView, showOnCanvas, useChatView } from "./chatViewStore";
import { UnlessDamaged } from "./Damaged";
import { InTerminalView } from "./InTerminalView";
import { TerminalAgentView } from "./TerminalAgentView";
import { listedTerminal, terminalRowId } from "./list/terminalRows";
import { chatWord } from "./chatWord";
import { chatMessages } from "./messages";
import { ChatSide } from "./side/ChatSide";
import { SideBar } from "./side/SideBar";
import { useSide } from "./side/sideStore";
import { ChatList } from "./list/ChatList";
import { chatListMessages } from "./list/messages";
import { startChat, useChatList } from "./list/useChatList";
import { ChatDock, DockButton } from "./terminal/ChatDock";
import { useDock } from "./terminal/dock";
import { useChatActions, useChatShown } from "./useChatShown";
import { useSeen } from "./useSeen";

/**
 * The chat view of the workspace on screen (`useChatOnScreen`), in the work area: under the bar, beside the rail and the
 * Agents panel. The list of the project's chats stands at its left, the chat beside it; the Agents panel keeps the right
 * lane, so both can be open. The canvas stays mounted and unseen under it (ProjectView), so its terminals and its place
 * are as they were on the way back; what surrounds the view takes the pointer, so that nothing unseen is clicked.
 */
export function ChatWorkspace({ nodeId }: { nodeId: string | null }) {
  const payload = useNodes((s) => (nodeId === null ? undefined : terminalOf(s.nodes[nodeId])));
  /** The agent on screen, for the keyboard's rule below, which is set once. */
  const shownRef = useRef(nodeId);
  shownRef.current = nodeId;
  const place = workArea(useLaneOccupied());
  const wanted = useChatView((s) => s.list);
  // With something open beside the conversation, the list steps aside where the chat would be left too narrow for both
  // (`ChatView`'s @3xl): it shows again when there is room, or when it is asked for.
  const width = useWindowWidth();
  const listRoom = (useSplitSize(LIST_SPLIT) ?? LANE_WIDTH) + FLOAT_INSET;
  const pane = useOpenPane();
  const squeezed = pane !== null && width - place.right - FLOAT_INSET - listRoom < ROOM_FOR_BOTH;
  const [forced, setForced] = useState(false);
  useEffect(() => {
    if (!squeezed) setForced(false);
  }, [squeezed]);
  const listed = wanted && (!squeezed || forced);
  const toggleList = () => {
    chatViewStore.setState({ list: !listed });
    setForced(!listed && squeezed);
  };

  // What gives the canvas the keyboard (Ctrl+Tab, Go to, a row of the Agents panel) goes to an agent: to its chat here
  // when it has one, else to the canvas, as nothing could be worked on under the view. The floating Settings page has
  // the same rule (src/settings/SettingsPage.tsx). Not Excalidraw focusing its own container, which it does by itself.
  useEffect(() => {
    const onFocusIn = ({ target }: FocusEvent) => {
      if (!(target instanceof Element) || !target.closest("[data-canvas-view]") || target.matches(".excalidraw")) return;
      const agent = terminalOfElement(target);
      if (agent !== null && isEngineNode(agent)) openChatView(agent);
      // The agent the view shows, a terminal's (its xterm took the keyboard under the view): the person stays here.
      else if (agent === null || agent !== shownRef.current) closeChatView();
    };
    document.addEventListener("focusin", onFocusIn);
    return () => document.removeEventListener("focusin", onFocusIn);
  }, []);

  // Ctrl+B, as T3's client has it for its sidebar, wherever the keyboard is in the view but in a terminal or an editor.
  const toggleRef = useRef(toggleList);
  toggleRef.current = toggleList;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "b" || !(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey || event.defaultPrevented || event.repeat) return;
      const { target } = event;
      if (target instanceof Element && target !== document.body && (!target.closest("[data-chat-view], [data-chat-list]") || target.closest(".xterm, .cm-editor"))) return;
      event.preventDefault();
      toggleRef.current();
    };
    // On the way down: the message field keeps its own keys from what is under the view.
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, []);

  // At the list itself while it shows; at the same edge, the start of the chat's head, once it is hidden.
  const toggle = <ListToggle listed={listed} toggle={toggleList} />;
  const menu = listed ? null : toggle;
  const side = useSide(width - place.right - FLOAT_INSET - (listed ? listRoom : 0), pane ? ROOM_FOR_BOTH : ROOM_FOR_CHAT);
  const bar = <SideBar nodeId={nodeId} side={side} />;
  return (
    <div className="absolute inset-0 z-20 flex" style={{ gap: FLOAT_INSET, paddingTop: LANE_TOP, paddingBottom: FLOAT_INSET, paddingLeft: FLOAT_INSET, paddingRight: place.right }}>
      {listed && <ListColumn head={toggle} openId={threadOfPayload(payload) ?? (nodeId !== null && listedTerminal(payload) ? terminalRowId(nodeId) : null)} />}
      <div className="flex min-w-0 flex-1 flex-col">
        {nodeId !== null && payload?.chatAside ? (
          <InTerminalView key={nodeId} nodeId={nodeId} payload={payload} menu={menu} bar={bar} />
        ) : nodeId !== null && payload && !payload.engine ? (
          <TerminalAgentView key={nodeId} nodeId={nodeId} payload={payload} menu={menu} bar={bar} />
        ) : nodeId !== null && payload ? (
          <OpenChat key={nodeId} nodeId={nodeId} payload={payload} menu={menu} bar={bar} />
        ) : (
          <NoChat menu={menu} />
        )}
      </div>
      <ChatSide nodeId={nodeId} side={side} />
    </div>
  );
}

/** The list's width is the person's to set, kept under this name; it starts at the lane's. */
const LIST_SPLIT = "chat-list";
/** The least a list keeps. */
const LIST_MIN = 224;

/**
 * The most it may take: what is left, less the gap, still holds the chat beside a pane (`ROOM_FOR_BOTH`). Wider, the
 * list would step aside by itself (`squeezed`) and its edge would be gone from under the pointer.
 */
function listMost(row: HTMLElement | null | undefined): number {
  if (!row) return LIST_MIN;
  const style = getComputedStyle(row);
  const inner = row.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0);
  return Math.max(LIST_MIN, Math.floor(inner - FLOAT_INSET - ROOM_FOR_BOTH));
}
/** The chat's width under which the conversation gives way to what stands beside it (`ChatView`, `@3xl/view`: 48rem). */
const ROOM_FOR_BOTH = 768;
/** And alone, beside the panel of what stands around its agent (`./side`). */
const ROOM_FOR_CHAT = 520;

function ListToggle({ listed, toggle }: { listed: boolean; toggle: () => void }) {
  const t = useMessages(chatListMessages);
  return (
    <IconButton data-list-toggle="" label={listed ? t.hide : t.show} hint={`${listed ? t.hide : t.show} · Ctrl+B`} aria-pressed={listed} onClick={toggle}>
      <PanelLeft />
    </IconButton>
  );
}

/** The list, at the left of the chat: the right lane stays the Agents panel's (`@/shell/lane`). */
function ListColumn({ openId, head }: { openId: string | null; head: ReactNode }) {
  const t = useMessages(chatMessages).view;
  const { shown, actions } = useChatList(openId);
  const column = useRef<HTMLDivElement>(null);
  const width = useSplitSize(LIST_SPLIT);
  // Its right edge, in the gap between it and the chat, is dragged to widen or narrow it.
  return (
    <div ref={column} style={width === null ? undefined : { width }} className={`relative flex max-w-[50%] shrink-0 flex-col ${width === null ? "w-84" : ""}`}>
      <ChatList shown={shown} actions={actions} head={head} />
      <SplitHandle
        splitKey={LIST_SPLIT}
        axis="x"
        grow={1}
        label={t.resizeList}
        measure={() => ({ size: column.current?.getBoundingClientRect().width ?? LANE_WIDTH, min: LIST_MIN, max: listMost(column.current?.parentElement) })}
        className="-right-3"
      />
    </div>
  );
}

/** No chat to show: the project has none yet, or the last one shown was closed. */
function NoChat({ menu }: { menu: ReactNode }) {
  const t = useMessages(chatListMessages);
  return (
    <section data-chat-view="" aria-label={t.title} className="dp-glass-strong flex h-full flex-col rounded-xl">
      <header className="flex h-12 shrink-0 items-center px-2">{menu}</header>
      <UnlessDamaged>
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 pb-12">
          <p className="text-(length:--text-ui) text-dp-text-2">{t.pick}</p>
          <Button type="button" size="sm" onClick={() => void startChat()}>
            <Plus aria-hidden />
            {t.newChat}
          </Button>
          <Button type="button" size="sm" variant="ghost" className="text-dp-text-2" onClick={askFresh}>
            {t.newWorktreeChat}
          </Button>
        </div>
      </UnlessDamaged>
    </section>
  );
}

function OpenChat({ nodeId, payload, menu, bar }: { nodeId: string; payload: TerminalPayload; menu: ReactNode; bar: ReactNode }) {
  const shown = useChatShown(nodeId, payload.name || AGENTS[payload.agent].label, payload);
  const actions = useChatActions(nodeId, payload);
  // Safe beside the card's own call: the chat is opened once (`@/engine/chatSession`).
  useEffect(() => openChat(nodeId, payload), [nodeId, payload]);
  // Asked for, it takes the keyboard: the message field, as a terminal gone to does.
  const field = useRef<HTMLTextAreaElement>(null);
  const asked = useChatView((s) => s.asked);
  useEffect(() => field.current?.focus(), [asked]);
  const threadId = payload.engine?.threadId;
  useSeen(threadId, true);
  const word = chatWord(shown);
  const worktree = useWorktree(payload.cwd, workplaceOf(payload));
  const pane = useOpenPane();
  const dock = useDock((s) => s.open);
  return (
    <ChatView
      agent={payload.agent}
      state={{ dot: DOT_OF_TONE[word.tone], label: word.label }}
      folder={payload.cwd}
      worktree={worktree}
      shown={shown}
      actions={actions}
      fieldRef={field}
      onShowOnCanvas={() => showOnCanvas(nodeId)}
      tools={
        <>
          {/* Its memory, as its card's header says it: nothing while no process of its own runs. */}
          <RamChip nodeId={nodeId} />
          {hasTwoViews(payload) && <AgentViewSwitch nodeId={nodeId} payload={payload} />}
          <BesideButtons />
          <DockButton chatId={nodeId} folder={payload.cwd} />
        </>
      }
      menu={menu}
      bar={bar}
      beside={pane && <ChatBeside nodeId={nodeId} pane={pane} />}
      under={dock && <ChatDock chatId={nodeId} name={shown.name} folder={payload.cwd} />}
    />
  );
}
