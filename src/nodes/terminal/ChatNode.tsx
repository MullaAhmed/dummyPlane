import { memo, useEffect, useRef, useState, type ReactNode } from "react";
import { Maximize2 } from "lucide-react";
import { AGENTS } from "@/agents/catalog";
import { duplicateTerminal, requestClose } from "@/agents/terminals";
import { canvasStore, useCanvas } from "@/canvas/canvasStore";
import { useEntrance } from "@/canvas/entranceSignal";
import { Button } from "@/components/ui/button";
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
import { useAskRoom } from "./askRoom";
import { useChatSize } from "./chatSize";
import { frameStyle, NODE_FRAME } from "./frame";
import { MinimizedCard } from "./MinimizedCard";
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

  // Looked at a second after it comes near, and put right if its conversation does not show (`@/chat/nearCheck`).
  useEffect(() => (rootRef.current ? watchNear(nodeId, rootRef.current) : undefined), [nodeId]);
  useChatSize(nodeId);
  const drawKey = useRedraws(nodeId);
  // What it asks in words and choices, when that is what its card shows: an approval stands before it.
  const asking = shown.refusal || shown.approvals.length > 0 ? null : (shown.questions[0]?.requestId ?? (shown.secrets.length > 0 || shown.blocked ? null : (shown.asks?.part ?? null)));
  useAskRoom(nodeId, rootRef, asking && `${drawKey} ${asking}`, false);

  const header = <ChatHeader nodeId={nodeId} payload={payload} />;
  // Its word, not its process status: a chat also starts, reconnects, and can be deleted (`chatWord`).
  const word = chatWord(shown);
  // Cut off, and nothing else said of it or by the person: one press goes on. What is typed stays theirs to send.
  const cutOff =
    !shown.archived && shown.link.state === "ready" && (shown.phase === "interrupted" || shown.phase === "stopped") && word.tone === "ready" && !shown.blocked && !shown.asks && !shown.sending && shown.draft.trim() === "" && shown.files.length === 0 && shown.queued.length === 0;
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
      setMode={!shown.archived && (shown.link.state === "ready" || starts(shown.link)) ? actions.setMode : undefined}
      action={cutOff && actions.say ? <ContinueButton say={actions.say} /> : undefined}
    />
  );
  return (
    <ChatCard nodeId={nodeId} header={header} foot={foot} shown={shown} actions={actions} selected={selected} enterDelay={entering} rootRef={rootRef} scrollRef={scrollRef} modeInFoot drawKey={drawKey} grown={payload.askRoom !== undefined}>
      <ArrivalFlash nodeId={nodeId} />
      {/* Going to its terminal view: under its header, over its conversation, which stays as it is meanwhile. */}
      <SwitchCard nodeId={nodeId} place="top-12" />
    </ChatCard>
  );
}

/**
 * A chat whose agent reported its work done, or that the person minimized: a terminal's small card
 * (`./MinimizedCard.tsx`), whose element is too small to hold a conversation, a field and a foot. The chat stays linked.
 */
export function MinimizedChat({ nodeId, payload }: { nodeId: string; payload: TerminalPayload }) {
  const selected = useCanvas((s) => s.view.selectedIds.includes(nodeId));
  const status = useTerminalStatus(nodeId);
  const activity = useActivity(nodeId);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => openChat(nodeId, payload), [nodeId, payload]);
  // Minimized while it stood grown for a question: it opens at its own size.
  useAskRoom(nodeId, root, null, true);
  return (
    <div ref={root} data-terminal={nodeId} className={NODE_FRAME} style={frameStyle(selected, activity?.activity === "waiting", payload.decider === true)}>
      <MinimizedCard nodeId={nodeId} payload={payload} status={status} activity={activity} />
      <ArrivalFlash nodeId={nodeId} />
    </div>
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

/** Asks a cut-off chat to go on, as a message of the person's. Gone with the press: once is enough; back if it did not arrive. */
function ContinueButton({ say }: { say: (words: string) => Promise<boolean> }) {
  const t = useMessages(chatMessages).goOn;
  const [pressed, setPressed] = useState(false);
  // Two presses before it is drawn again still send one.
  const sent = useRef(false);
  if (pressed) return null;
  return (
    <Button
      type="button"
      variant="outline"
      size="xs"
      data-chat-continue=""
      onClick={() => {
        if (sent.current) return;
        sent.current = true;
        setPressed(true);
        void say(t.line).then((arrived) => {
          if (arrived) return;
          sent.current = false;
          setPressed(false);
        });
      }}
    >
      {t.button}
    </Button>
  );
}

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
  action,
}: { nodeId: string; payload: TerminalPayload; label: string; tone: PillTone; works: boolean; setMode?: ChatActions["setMode"]; action?: ReactNode } & Pick<ChatShown, "mode" | "nextMode" | "threadMode">) {
  const status = useTerminalStatus(nodeId);
  const activity = useActivity(nodeId);
  const word: FootWord = { label, tone };
  const permissions = setMode && <ModeChoice foot mode={mode} next={nextMode} threadMode={threadMode} works={works} setMode={setMode} />;
  return <AgentFoot nodeId={nodeId} payload={payload} status={status} activity={activity} word={word} permissions={permissions} action={action} />;
});
