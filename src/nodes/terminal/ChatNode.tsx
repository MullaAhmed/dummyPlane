import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { AGENTS } from "@/agents/catalog";
import { stateWords } from "@/agents/messages";
import { requestClose } from "@/agents/terminals";
import { canvasStore, useCanvas } from "@/canvas/canvasStore";
import { useEntrance } from "@/canvas/entranceSignal";
import { ChatCard } from "@/chat/ChatCard";
import type { ChatShown } from "@/chat/shown";
import { useChatActions, useChatShown } from "@/chat/useChatShown";
import { useUiRequest } from "@/commands/uiRequests";
import { openChat } from "@/engine/chatSession";
import { engineMessages } from "@/engine/messages";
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
import type { PillTone } from "./pill";
import { StatusPill } from "./StatusPill";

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

  const header = <ChatHeader nodeId={nodeId} payload={payload} shown={shown} />;
  return (
    <ChatCard nodeId={nodeId} header={header} shown={shown} actions={actions} selected={selected} enterDelay={entering} rootRef={rootRef} scrollRef={scrollRef}>
      <ArrivalFlash nodeId={nodeId} />
    </ChatCard>
  );
}

/** The header's word for the chat, in the agents' one vocabulary (Working, Waiting, Ready, Failed) and the pill's tones. */
export function chatWord({ link, phase, approvals, questions, secrets }: Pick<ChatShown, "link" | "phase" | "approvals" | "questions" | "secrets">): { label: string; tone: PillTone } {
  const t = engineMessages.states;
  if (link.state === "connecting" || link.state === "getting") return { label: t.starting, tone: "starting" };
  if (link.state === "reconnecting") return { label: t.reconnecting, tone: "starting" };
  if (link.state !== "ready") return { label: stateWords.failed, tone: "failed" };
  if (approvals.length + questions.length + secrets.length > 0) return { label: stateWords.waiting, tone: "waiting" };
  if (phase === "stopping") return { label: t.stopping, tone: "working" };
  if (phase === "running" || phase === "queued") return { label: stateWords.working, tone: "working" };
  if (phase === "failed") return { label: stateWords.failed, tone: "failed" };
  return { label: stateWords.ready, tone: "ready" };
}

/** The pill reads the word it is given; this status only keeps it from counting the node as a stopped process. */
const SHOWN_STATUS: TerminalStatus = { state: "running" };

/** A terminal's header, cut to what a chat has: its agent, its name, where it stands, its model, Close. */
export function ChatHeader({ nodeId, payload, shown }: { nodeId: string; payload: TerminalPayload; shown: ChatShown }) {
  const [editing, setEditing] = useState(false);
  // "Rename" of the palette, as a terminal's header takes it.
  useUiRequest("renameTerminal", (request) => {
    if (request.id !== nodeId) return false;
    setEditing(true);
    return true;
  });
  const close = useMessages(nodesMessages).terminal.close;
  const meta = AGENTS[payload.agent];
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
        <StatusPill status={SHOWN_STATUS} word={chatWord(shown)} labelClassName="@max-xs/head:sr-only" />
        {payload.engine && <span className={cn(WIDE_ONLY, "px-1 text-xs text-dp-text-2")}>{modelLabel(payload.engine.model)}</span>}
        <HeaderButton label={close} onClick={() => requestClose(nodeId)}>
          <X />
        </HeaderButton>
      </NodeHeaderEnd>
    </NodeHeader>
  );
}
