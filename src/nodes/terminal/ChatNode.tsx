import { memo, useEffect, useRef, useState } from "react";
import { Maximize2, X } from "lucide-react";
import { AGENTS } from "@/agents/catalog";
import { requestClose } from "@/agents/terminals";
import { canvasStore, useCanvas } from "@/canvas/canvasStore";
import { useEntrance } from "@/canvas/entranceSignal";
import { ChatCard } from "@/chat/ChatCard";
import { openChatView } from "@/chat/chatViewStore";
import { chatWord } from "@/chat/chatWord";
import { useHasKeyboard, useSeen } from "@/chat/useSeen";
import { chatMessages } from "@/chat/messages";
import type { ChatShown } from "@/chat/shown";
import { useChatActions, useChatShown } from "@/chat/useChatShown";
import { useUiRequest } from "@/commands/uiRequests";
import { openChat } from "@/engine/chatSession";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { modelLabel } from "@/mission/router";
import { nodesMessages } from "@/nodes/messages";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import type { TerminalStatus } from "@/store/terminalStatus";
import { ArrivalFlash } from "./ArrivalFlash";
import { keepChatWheel } from "./chatWheel";
import { NameField } from "./NameField";
import { HeaderButton, NodeHeader, NodeHeaderEnd, WIDE_ONLY } from "./NodeHeader";
import { StatusPill } from "./StatusPill";
import { ManagerBadge } from "./TerminalHeader";
import { useWorktree, workplaceOf } from "./worktree";
import { WorktreeFact } from "./WorktreeFact";

/** Escape in a chat: the node let go and unselected, the keyboard the canvas's again. */
const letGo = () => canvasStore.getState().api?.updateScene({ appState: { activeEmbeddable: null, selectedElementIds: {}, selectedGroupIds: {} } });

/**
 * An agent run by the engine, drawn as its conversation (`TerminalPayload.engine`). It is a terminal node all the same,
 * so its links, board cards, group and name are an agent's; only its body differs: the chat's parts (`@/chat`), which
 * the chat view draws too. The chat's link to the engine lives outside React (`@/engine/chatSession`): a workspace
 * switch unmounts this view, not the chat.
 */
export function ChatNode({ nodeId, payload }: { nodeId: string; payload: TerminalPayload }) {
  const selected = useCanvas((s) => s.view.selectedIds.includes(nodeId));
  const entering = useEntrance(nodeId);
  const shown = useChatShown(nodeId, payload.name || AGENTS[payload.agent].label, payload);
  const actions = useChatActions(nodeId, payload, letGo);
  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => openChat(nodeId, payload), [nodeId, payload]);

  useEffect(() => {
    const root = rootRef.current;
    const canvas = root?.closest<HTMLElement>(".excalidraw");
    if (!root || !canvas) return;
    return keepChatWheel(root, () => scrollRef.current, canvas);
  }, []);

  useSeen(payload.engine?.threadId, useHasKeyboard(rootRef));

  const header = <ChatHeader nodeId={nodeId} payload={payload} shown={shown} />;
  return (
    <ChatCard nodeId={nodeId} header={header} shown={shown} actions={actions} selected={selected} enterDelay={entering} rootRef={rootRef} scrollRef={scrollRef}>
      <ArrivalFlash nodeId={nodeId} />
    </ChatCard>
  );
}

/** The pill reads the word it is given; this status only keeps it from counting the node as a stopped process. */
const SHOWN_STATUS: TerminalStatus = { state: "running" };

interface HeaderProps {
  nodeId: string;
  payload: TerminalPayload;
  shown: ChatShown;
}

/** Of what the chat shows, its header says one word: drawn again when that word changes, not at each letter typed under it. */
function sameHeader(before: HeaderProps, after: HeaderProps): boolean {
  const [was, is] = [chatWord(before.shown), chatWord(after.shown)];
  return before.nodeId === after.nodeId && before.payload === after.payload && was.label === is.label && was.tone === is.tone;
}

/** A terminal's header, cut to what a chat has: its agent, its name, the worktree it works in, where it stands, its model, Close. */
export const ChatHeader = memo(function ChatHeader({ nodeId, payload, shown }: HeaderProps) {
  const [editing, setEditing] = useState(false);
  // "Rename" of the palette, as a terminal's header takes it.
  useUiRequest("renameTerminal", (request) => {
    if (request.id !== nodeId) return false;
    setEditing(true);
    return true;
  });
  const close = useMessages(nodesMessages).terminal.close;
  const open = useMessages(chatMessages).view.openChat;
  const meta = AGENTS[payload.agent];
  // A chat has no foot: its header names the worktree it works in, and says nothing of the project's own folder.
  const worktree = useWorktree(payload.cwd, workplaceOf(payload));
  return (
    <NodeHeader>
      <meta.Icon aria-hidden className="size-4 shrink-0" />
      <NameField
        value={payload.name || meta.label}
        detail={payload.title}
        editing={editing}
        onEditingChange={setEditing}
        onCommit={(next) => {
          if (next) nodesStore.getState().update(nodeId, { name: next });
        }}
      />
      <NodeHeaderEnd>
        {payload.coordinator && !editing && <ManagerBadge />}
        {worktree?.linked && <WorktreeFact worktree={worktree} className="hidden max-w-48 truncate px-1 text-xs text-dp-text-2 @md/head:block" />}
        <StatusPill status={SHOWN_STATUS} word={chatWord(shown)} labelClassName="@max-xs/head:sr-only" />
        {payload.engine && <span className={cn(WIDE_ONLY, "px-1 text-xs text-dp-text-2")}>{modelLabel(payload.engine.model)}</span>}
        <HeaderButton label={open} onClick={() => openChatView(nodeId)}>
          <Maximize2 />
        </HeaderButton>
        <HeaderButton label={close} onClick={() => requestClose(nodeId)}>
          <X />
        </HeaderButton>
      </NodeHeaderEnd>
    </NodeHeader>
  );
}, sameHeader);
