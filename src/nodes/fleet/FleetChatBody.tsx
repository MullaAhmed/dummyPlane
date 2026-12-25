import { useEffect, useRef } from "react";
import { AGENTS } from "@/agents/catalog";
import { canvasStore } from "@/canvas/canvasStore";
import { ChatBody } from "@/chat/ChatBody";
import { useChatActions, useChatShown } from "@/chat/useChatShown";
import { openChat } from "@/engine/chatSession";
import { missionOf } from "@/mission/store";
import { useGoalState } from "@/mission/useGoalState";
import type { TerminalPayload } from "@/nodes/types";
import { useNodes } from "@/store/nodes";
import { keepChatWheel } from "../terminal/chatWheel";

/** Escape in the Fleet's chat: the node let go and unselected, the keyboard the canvas's again. */
const letGo = () => canvasStore.getState().api?.updateScene({ appState: { activeEmbeddable: null, selectedElementIds: {}, selectedGroupIds: {} } });

/**
 * A Fleet's own session when the engine runs it (`session.engine`): the chat's parts, as a chat card draws them
 * (`@/chat/ChatBody`), in the Fleet node's body, above its mission. The chat lives outside React
 * (`@/engine/chatSession`): a workspace switch unmounts this, not the chat.
 */
export function FleetChatBody({ nodeId, session }: { nodeId: string; session: TerminalPayload }) {
  const shown = useChatShown(nodeId, session.name || AGENTS[session.agent].label, session);
  const actions = useChatActions(nodeId, session, letGo);
  // With no goal yet the panel's field is the one place to write: a chat with nothing in it keeps only its choices.
  const { asksGoal } = useGoalState(nodeId, useNodes((s) => missionOf(s.nodes[nodeId])));
  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => openChat(nodeId, session), [nodeId, session]);

  // Over the conversation the wheel scrolls it, as on a chat card, rather than panning the canvas.
  useEffect(() => {
    const root = rootRef.current;
    const canvas = root?.closest<HTMLElement>(".excalidraw");
    if (!root || !canvas) return;
    return keepChatWheel(root, () => scrollRef.current, canvas);
  }, []);

  return (
    <div ref={rootRef} data-fleet-chat={nodeId} className="flex h-full min-h-0 w-full flex-col">
      <ChatBody shown={shown} actions={actions} scrollRef={scrollRef} fieldFolded={asksGoal} />
    </div>
  );
}
