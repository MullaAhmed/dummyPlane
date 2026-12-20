import { useMemo, useRef } from "react";
import { approvalText } from "@/engine/approvalText";
import { editQueued, moveQueued, removeQueued, resumeQueue, setChatModel, showStep, steerWithQueued } from "@/engine/chatCommands";
import { answerChat, discardUnsent, retryChat, sendAgain, sendDraft, stopChat } from "@/engine/chatSession";
import { chatStore, useChat, useChatDraft, useChatLink } from "@/engine/chatStore";
import { feedInput, stepFailed } from "@/engine/chatView";
import { feedOf, type FeedRow } from "@/engine/feed";
import { chatPhase, pendingApprovals, queuedMessages, type ChatState } from "@/engine/reducer";
import type { TerminalPayload } from "@/nodes/types";
import type { ChatActions, ChatShown, RequestOutcome } from "./shown";

/** How a request ended: one let go unanswered (its run stopped) is neither allowed nor denied. */
export function requestOutcome(chat: ChatState, requestId: string): RequestOutcome {
  const approval = chat.approvals[requestId];
  if (!approval || pendingApprovals(chat).some((one) => one.id === requestId)) return "waiting";
  if (approval.status !== "resolved") return "unanswered";
  return approval.decision === "accept" ? "allowed" : approval.decision === "decline" ? "denied" : "unanswered";
}

/** A chat of the engine as the chat's parts draw it (`./shown.ts`): the canvas's card and the chat view read the same. */
export function useChatShown(nodeId: string, name: string, payload: TerminalPayload): ChatShown {
  const chat = useChat(nodeId);
  const link = useChatLink(nodeId);
  const draft = useChatDraft(nodeId);
  // The rows of the last reading: a row nothing changed in stays the same object, and is not drawn again.
  const before = useRef<readonly FeedRow[]>([]);
  const rows = useMemo(() => (before.current = feedOf(feedInput(chat), before.current)), [chat]);
  const read = useMemo(
    () => ({
      phase: chatPhase(chat),
      approvals: pendingApprovals(chat).map(({ id, kind, prompt }) => ({ id, kind, ...(prompt ? approvalText(prompt) : { cut: false, hidden: [] }) })),
      outcomeOf: (requestId: string) => requestOutcome(chat, requestId),
      stepFailed: (stepId: string) => stepFailed(chat, stepId),
      queued: queuedMessages(chat),
      errors: chat.errors,
    }),
    [chat],
  );
  return { name, link, rows, draft, model: payload.engine?.model ?? "", ...read };
}

/** What the chat's parts ask for, sent to the engine. The same object for as long as the chat's node and payload are. */
export function useChatActions(nodeId: string, payload: TerminalPayload, leave?: () => void): ChatActions {
  return useMemo(
    () => ({
      setDraft: (text) => chatStore.getState().setDraft(nodeId, text),
      send: (how) => void sendDraft(nodeId, how),
      sendAgain: (messageId) => void sendAgain(nodeId, messageId),
      discard: (messageId) => discardUnsent(nodeId, messageId),
      stop: () => void stopChat(nodeId),
      setModel: (model) => void setChatModel(nodeId, model),
      answer: (approvalId, decision) => answerChat(nodeId, approvalId, decision),
      openStep: (stepId) => showStep(nodeId, stepId),
      retry: () => retryChat(nodeId, payload),
      queue: {
        edit: (runId, text) => editQueued(nodeId, runId, text),
        remove: (runId) => removeQueued(nodeId, runId),
        move: (runId, next) => moveQueued(nodeId, runId, next),
        steer: (runId) => steerWithQueued(nodeId, runId),
        resume: () => resumeQueue(nodeId),
      },
      leave,
    }),
    [nodeId, payload, leave],
  );
}
