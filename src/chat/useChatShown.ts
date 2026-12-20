import { useDeferredValue, useMemo, useRef } from "react";
import { useStore } from "zustand";
import { approvalText } from "@/engine/approvalText";
import { answerQuestion, dismissQuestion, rewindChat, secretsAsked, sendSecret } from "@/engine/chatAnswers";
import { editQueued, moveQueued, removeQueued, resumeQueue, setChatModel, showStep, steerWithQueued } from "@/engine/chatCommands";
import { attachFile, removeFile, retryFile } from "@/engine/chatFiles";
import { answerChat, discardUnsent, retryChat, sendAgain, sendDraft, stopChat } from "@/engine/chatSession";
import { chatOf, chatStore, useChatDraft, useChatFiles, useChatLink } from "@/engine/chatStore";
import { rewindable, stepFailed, waitingOn } from "@/engine/chatView";
import { turnsOf } from "@/engine/code/changes";
import { chatPhase, emptyChat, pendingApprovals, queuedMessages, type ChatState } from "@/engine/reducer";
import { readStill, wordsOf } from "@/engine/stillChat";
import type { TerminalPayload } from "@/nodes/types";
import { openBeside } from "./beside/besideStore";
import { closeCards } from "./closeCards";
import type { ChatActions, ChatShown, LiveWords, RequestOutcome, ShownApproval } from "./shown";
import { turnLines } from "./turnLines";

/** How a request ended: one let go unanswered (its run stopped) is neither allowed nor denied. */
export function requestOutcome(chat: ChatState, requestId: string): RequestOutcome {
  const approval = chat.approvals[requestId];
  if (!approval || pendingApprovals(chat).some((one) => one.id === requestId)) return "waiting";
  if (approval.status !== "resolved") return "unanswered";
  return approval.decision === "accept" ? "allowed" : approval.decision === "decline" ? "denied" : "unanswered";
}

/** A request as its card shows it: what it asks and why, the characters a screen would not draw named in both. */
export function shownApproval({ requestId, requestKind, prompt, from, reason, guarded, cut }: ReturnType<typeof waitingOn>["approvals"][number]): ShownApproval {
  const asked = prompt ? approvalText(prompt) : { cut: false, hidden: [] };
  const why = reason ? approvalText(reason) : null;
  return {
    id: requestId,
    kind: requestKind,
    from,
    ...asked,
    ...(why ? { reason: why.text, cut: asked.cut || why.cut, hidden: [...new Set([...asked.hidden, ...why.hidden])] } : {}),
    ...(guarded ? { guarded } : {}),
    ...(cut ? { endMissing: true } : {}),
  };
}

/**
 * A chat of the engine as the chat's parts draw it (`./shown.ts`): the canvas's card and the chat view read the same.
 * Words that stream in draw nothing here: the row they are in follows them itself (`words`).
 */
export function useChatShown(nodeId: string, name: string, payload: TerminalPayload): ChatShown {
  const [read, words] = useMemo(
    (): [ReturnType<typeof readStill>, LiveWords] => [readStill(), { subscribe: chatStore.subscribe, of: (messageId) => wordsOf(chatOf(nodeId), messageId) }],
    [nodeId],
  );
  const { chat, rows } = useStore(chatStore, (s) => read(s.chats[nodeId] ?? emptyChat));
  const link = useChatLink(nodeId);
  const draft = useChatDraft(nodeId);
  const files = useChatFiles(nodeId);
  const linesBefore = useRef<ReturnType<typeof turnLines>>(undefined);
  const lines = useMemo(() => (linesBefore.current = turnLines(rows, turnsOf(chat), linesBefore.current)), [rows, chat]);
  const threadId = payload.engine?.threadId ?? "";
  // After the letter itself is drawn: in a long chat, every message of the person's is drawn again for the first one.
  const writes = useDeferredValue(draft.trim() !== "" || files.length > 0);
  const facts = useMemo(() => {
    const phase = chatPhase(chat);
    const { approvals, questions } = waitingOn(threadId, chat);
    // Only while nothing works, and not over words being written: a message gone back to returns to the field.
    const back = writes || phase === "running" || phase === "stopping" || phase === "queued" ? {} : rewindable(chat);
    return {
      phase,
      approvals: approvals.map(shownApproval),
      questions,
      secrets: secretsAsked(chat).filter((secret) => secret.status === "pending"),
      canGoBack: (messageId: string) => Object.prototype.hasOwnProperty.call(back, messageId),
      outcomeOf: (requestId: string) => requestOutcome(chat, requestId),
      stepFailed: (stepId: string) => stepFailed(chat, stepId),
      queued: queuedMessages(chat),
      errors: chat.errors,
    };
  }, [chat, threadId, writes]);
  return { name, link, folder: payload.cwd, rows, words, draft, files, model: payload.engine?.model ?? "", turnLines: lines, ...facts };
}

/** What the chat's parts ask for, sent to the engine. The same object for as long as the chat's node and payload are. */
export function useChatActions(nodeId: string, payload: TerminalPayload, leave?: () => void): ChatActions {
  return useMemo(
    () => ({
      setDraft: (text) => chatStore.getState().setDraft(nodeId, text),
      send: (how) => void sendDraft(nodeId, how),
      sendAgain: (messageId) => void sendAgain(nodeId, messageId),
      discard: (messageId) => discardUnsent(nodeId, messageId),
      attach: (files) => files.forEach((file) => attachFile(nodeId, file)),
      retryFile: (id) => retryFile(nodeId, id),
      removeFile: (id) => removeFile(nodeId, id),
      stop: () => void stopChat(nodeId),
      setModel: (model) => void setChatModel(nodeId, model),
      answer: (approvalId, decision) => answerChat(nodeId, approvalId, decision),
      answerQuestion: (requestId, answers) => answerQuestion(nodeId, requestId, answers),
      dismissQuestion: (requestId) => dismissQuestion(nodeId, requestId),
      sendSecret: (requestId, answer) => sendSecret(nodeId, requestId, answer),
      goBack: async (messageId) => {
        const { done, aside } = await rewindChat(nodeId, messageId);
        // Something was written meanwhile: the message's words go after it, never lost.
        if (aside) chatStore.getState().setDraft(nodeId, `${chatStore.getState().drafts[nodeId] ?? ""}\n\n${aside}`);
        return done;
      },
      openStep: (stepId) => showStep(nodeId, stepId),
      openTurn: (turn) => openBeside(nodeId, "changes", turn),
      retry: () => retryChat(nodeId, payload),
      close: () => closeCards([nodeId]),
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
