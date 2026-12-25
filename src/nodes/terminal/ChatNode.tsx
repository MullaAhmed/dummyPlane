import { memo, useEffect, useRef } from "react";
import { Maximize2 } from "lucide-react";
import { AGENTS } from "@/agents/catalog";
import { duplicateTerminal, requestClose } from "@/agents/terminals";
import { canvasStore, useCanvas } from "@/canvas/canvasStore";
import { useEntrance } from "@/canvas/entranceSignal";
import { ChatCard } from "@/chat/ChatCard";
import { starts } from "@/chat/ChatLinkPane";
import { openChatView } from "@/chat/chatViewStore";
import { chatWord } from "@/chat/chatWord";
import { useHasKeyboard, useSeen } from "@/chat/useSeen";
import { chatMessages } from "@/chat/messages";
import { ModeChoice } from "@/chat/ModeChoice";
import { watchNear } from "@/chat/nearCheck";
import { useRedraws } from "@/chat/redraw";
import type { ChatActions, ChatShown } from "@/chat/shown";
import { useChatActions, useChatShown } from "@/chat/useChatShown";
import { openChat } from "@/engine/chatSession";
import { useMessages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { nodesMessages } from "@/nodes/messages";
import type { TerminalPayload } from "@/nodes/types";
import { useActivity } from "@/store/agentActivity";
import { useNodes } from "@/store/nodes";
import { useTerminalStatus } from "@/store/terminalStatus";
import { AgentFoot, type FootWord } from "./AgentFoot";
import { ArrivalFlash } from "./ArrivalFlash";
import { keepChatWheel } from "./chatWheel";
import { SwitchCard } from "./SwitchCard";
import { HeaderButton } from "./NodeHeader";
import type { PillTone } from "./pill";
import { TerminalHeader } from "./TerminalHeader";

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

  // Looked at a second after it comes near, and put right if its conversation does not show (`@/chat/nearCheck`). Not
  // while minimized: its card has no room for a conversation.
  const minimized = payload.minimized === true;
  useEffect(() => (rootRef.current && !minimized ? watchNear(nodeId, rootRef.current) : undefined), [nodeId, minimized]);
  const drawKey = useRedraws(nodeId);

  const header = <ChatHeader nodeId={nodeId} payload={payload} />;
  // Its word, not its process status: a chat also starts, reconnects, and can be deleted (`chatWord`).
  const word = chatWord(shown);
  const foot = (
    <ChatFoot
      nodeId={nodeId}
      payload={payload}
      label={word.label}
      tone={word.tone}
      mode={shown.mode}
      nextMode={shown.nextMode}
      threadMode={shown.threadMode}
      works={shown.phase === "running" || shown.phase === "stopping"}
      // As its model, under the field: only while a choice can be taken.
      setMode={shown.link.state === "ready" || starts(shown.link) ? actions.setMode : undefined}
    />
  );
  return (
    <ChatCard nodeId={nodeId} header={header} foot={foot} shown={shown} actions={actions} selected={selected} enterDelay={entering} rootRef={rootRef} scrollRef={scrollRef} modeInFoot drawKey={drawKey}>
      <ArrivalFlash nodeId={nodeId} />
      {/* Going to its terminal view: under its header, over its conversation, which stays as it is meanwhile. */}
      <SwitchCard nodeId={nodeId} place="top-12" />
    </ChatCard>
  );
}

/**
 * A terminal's header, for a chat (`TerminalHeader` leaves out what acts on a process): its agent, its name, its memory
 * where it can be told, its model, the way to its Chat view, Edit, "⋯", Close. Its status is the foot's. Drawn again when
 * the chat's payload or its agent's state changes, not at each letter typed under it.
 */
export const ChatHeader = memo(function ChatHeader({ nodeId, payload }: { nodeId: string; payload: TerminalPayload }) {
  const status = useTerminalStatus(nodeId);
  const activity = useActivity(nodeId);
  const workspaceId = useNodes((s) => s.nodes[nodeId]?.workspaceId);
  const t = useMessages(nodesMessages).terminal;
  const open = useMessages(chatMessages).view.openChat;
  return (
    <TerminalHeader
      nodeId={nodeId}
      payload={payload}
      status={status}
      activity={activity}
      showStatus={false}
      onDuplicate={workspaceId ? () => void duplicateTerminal(workspaceId, nodeId).catch((error: unknown) => toastError(t.duplicateFailed, { error })) : undefined}
      onClose={() => requestClose(nodeId)}
      extra={
        <HeaderButton label={open} onClick={() => openChatView(nodeId)}>
          <Maximize2 />
        </HeaderButton>
      }
    />
  );
});

/** A terminal's foot, for a chat: where it stands in its own word and for how long, its worktree, its permissions, its router, Link. */
export const ChatFoot = memo(function ChatFoot({
  nodeId,
  payload,
  label,
  tone,
  mode,
  nextMode,
  threadMode,
  works,
  setMode,
}: { nodeId: string; payload: TerminalPayload; label: string; tone: PillTone; works: boolean; setMode?: ChatActions["setMode"] } & Pick<ChatShown, "mode" | "nextMode" | "threadMode">) {
  const status = useTerminalStatus(nodeId);
  const activity = useActivity(nodeId);
  const word: FootWord = { label, tone };
  const permissions = setMode && <ModeChoice foot mode={mode} next={nextMode} threadMode={threadMode} works={works} setMode={setMode} />;
  return <AgentFoot nodeId={nodeId} payload={payload} status={status} activity={activity} word={word} permissions={permissions} />;
});
