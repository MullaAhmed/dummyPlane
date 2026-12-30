import { useFullAutoLines, withFullAutoLines } from "@/agents/fullAutoLines";
import { earlierLine } from "@/engine/earlierConversation";
import { useDeferredValue, useEffect, useMemo, useRef } from "react";
import { useStore } from "zustand";
import { notePastedBlock } from "@/agents/typedWords";
import { approvalText } from "@/engine/approvalText";
import { chatModeOf, stricter, threadModeOf } from "@/engine/chatMode";
import { setChatMode } from "@/engine/chatModePicker";
import { goAhead } from "@/engine/planAnswer";
import { toast } from "sonner";
import { answerApproval, answerQuestion, dismissQuestion, rewindChat, secretsAsked, sendSecret } from "@/engine/chatAnswers";
import { restoreListOfChat } from "@/engine/code/chat";
import { readForRestore, restoreBlockOf } from "@/engine/restoreBlock";
import { editQueued, moveQueued, removeQueued, resumeQueue, setChatEffort, setChatModel, setChatSwitch, settleEffort, showStep, steerWithQueued } from "@/engine/chatCommands";
import { attachFile, removeFile, retryFile } from "@/engine/chatFiles";
import { clearErrors, discardUnsent, retryChat, sendAgain, sendChat, sendDraft, stopChat, wholeChat } from "@/engine/chatSession";
import { chatOf, chatStore, useChatDraft, useChatFiles, useChatLink, useElsewhere } from "@/engine/chatStore";
import { chatCommands } from "@/engine/commandList";
import { findFiles } from "@/engine/projectFiles";
import { rewindable, standingPlan, stepFailed, waitingOn } from "@/engine/chatView";
import { turnsOf } from "@/engine/code/changes";
import { chatPhase, emptyChat, pendingApprovals, queuedMessages, type ChatState } from "@/engine/reducer";
import { readStill, wordsOf } from "@/engine/stillChat";
import { withTask } from "@/engine/together/sender";
import { withVisits } from "@/engine/visits";
import { shellStore } from "@/engine/roster";
import { applyChoices, startWithout } from "@/engine/together/rechoose";
import { messages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { readEffort } from "@/mission/router";
import type { ChatMode, TerminalPayload } from "@/nodes/types";
import { withoutOf } from "@/nodes/without/WithoutLine";
import { putQuestionAside } from "@/store/textQuestions";
import { useAskedInText } from "./askedInText";
import { isArchivedChat, takeOut } from "./archived";
import { useBlockedReport } from "./blocked";
import { openChatView } from "./chatViewStore";
import { CHAT_VIEW } from "./client/switch";
import { openBeside } from "./beside/besideStore";
import { sayChangesGone } from "./client/changesGone";
import { showFile, showTurn } from "./client/files";
import { closeCards } from "./closeCards";
import { chatMessages } from "./messages";
import { answerRefusal, useRefusal } from "./refusal";
import { forgetImageUrl } from "./sentImageUrl";
import type { ChatActions, ChatShown, LiveWords, RequestOutcome, ShownApproval } from "./shown";
import { turnLines } from "./turnLines";
import { rowsShown } from "./shownRows";
import { useChatSetting } from "@/settings/chatSettings";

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
  const { chat, rows: engineRows } = useStore(chatStore, (s) => read(s.chats[nodeId] ?? emptyChat));
  // What it said in its terminal view, one row a visit (`@/engine/visits`).
  const saved = payload.engine?.visits;
  // Its first message is the task it was opened with; of a long chat not read whole, the first one here is a later one.
  const spawned = payload.spawnedBy !== undefined && !chat.more;
  // Full auto's quiet lines, where the step they let through happened (`@/agents/fullAutoLines`).
  const fullAutoList = useFullAutoLines(nodeId);
  const earlier = payload.engine?.earlier;
  const lineList = useMemo(() => {
    const line = earlierLine(earlier);
    return line ? [line, ...fullAutoList] : fullAutoList;
  }, [fullAutoList, earlier?.threadId]);
  // What happened before the turns that were read has no place among them yet.
  const start = chat.more ? startOfRead(chat) : "";
  const visits = useMemo(() => (start ? saved?.filter((visit) => visit.from >= start) : saved), [saved, start]);
  const fullAuto = useMemo(() => (start ? lineList.filter((line) => line.at >= Date.parse(start)) : lineList), [lineList, start]);
  // Settings > Chat > "Tool calls", before the lines under the turns are placed (`./shownRows.ts`).
  const tools = useChatSetting("toolCallVisibility");
  const rows = useMemo(() => rowsShown(withFullAutoLines(withTask(withVisits(engineRows, chat, visits), spawned), fullAuto, chat), tools, (id) => stepFailed(chat, id)), [engineRows, chat, visits, spawned, fullAuto, tools]);
  const link = useChatLink(nodeId);
  const draft = useChatDraft(nodeId);
  const files = useChatFiles(nodeId);
  const elsewhere = useElsewhere(nodeId);
  const linesBefore = useRef<ReturnType<typeof turnLines>>(undefined);
  const lines = useMemo(() => (linesBefore.current = turnLines(rows, turnsOf(chat), linesBefore.current)), [rows, chat]);
  const threadId = payload.engine?.threadId ?? "";
  // Read again at each drawing, so with the card and the conversation; the list's row is all there is before that one is read.
  // Not read yet (the engine starts): the mode its card has, which is the one its thread was last given.
  const threadMode = useStore(shellStore, () => threadModeOf(nodeId) ?? payload.engine?.mode ?? chatModeOf(nodeId));
  const modes = modesShown(threadMode, payload.engine?.next);
  const refusal = useRefusal(nodeId);
  const unsettled = payload.engine !== undefined && !payload.engine.effort;
  useEffect(() => {
    if (unsettled) void settleEffort(nodeId);
  }, [nodeId, unsettled, link, payload.engine?.model]);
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
      sending: chat.entries.some((entry) => entry.kind === "message" && entry.pending === true),
    };
  }, [chat, threadId, writes]);
  const blocked = useBlockedReport(payload, facts.phase);
  const asks = useAskedInText(nodeId, facts.phase);
  const plan = useMemo(() => standingPlan(chat), [chat]);
  return { name, link, archived: isArchivedChat(chat), more: chat.more === true, blocked, asks, plan, folder: payload.cwd, rows, words, draft, files, elsewhere, model: payload.engine?.model ?? "", effort: readEffort(payload.engine?.effort), fast: payload.engine?.fast, ultracode: payload.engine?.ultracode, thinking: payload.engine?.thinking, contextWindow: payload.engine?.contextWindow, turnLines: lines, refusal, without: withoutOf(payload), ...modes, ...facts };
}

/** When the first of the turns here began: what a long chat not read whole starts with. */
const startOfRead = (chat: ChatState): string => Object.values(chat.runs).reduce((first, run) => (run.startedAt && (!first || run.startedAt < first) ? run.startedAt : first), "");

/** A stricter choice counts at once, whatever the engine still has; a looser one stands beside the one in force. */
export function modesShown(threadMode: ChatMode, next: ChatMode | undefined): Pick<ChatShown, "mode" | "nextMode" | "threadMode"> {
  if (next === undefined || next === threadMode) return { mode: threadMode, threadMode };
  return stricter(threadMode, next) === next ? { mode: next, threadMode } : { mode: threadMode, nextMode: next, threadMode };
}

/** What the chat's parts ask for, sent to the engine. The same object for as long as the chat's node and payload are. */
export function useChatActions(nodeId: string, payload: TerminalPayload, leave?: () => void): ChatActions {
  return useMemo(
    () => ({
      setDraft: (text) => chatStore.getState().setDraft(nodeId, text),
      earlier: () => wholeChat(nodeId),
      send: (how) => void sendDraft(nodeId, how),
      sendAgain: (messageId) => void sendAgain(nodeId, messageId),
      discard: (messageId) => discardUnsent(nodeId, messageId),
      clearErrors: () => clearErrors(nodeId),
      attach: (files) => files.forEach((file) => attachFile(nodeId, file)),
      pasted: (text) => notePastedBlock(nodeId, text),
      commands: () => chatCommands(nodeId),
      findFiles: (query) => findFiles(nodeId, query),
      retryFile: (id) => retryFile(nodeId, id),
      removeFile: (id) => {
        forgetImageUrl(id);
        removeFile(nodeId, id);
      },
      stop: () => void stopChat(nodeId, "person"),
      say: (words) => sendChat(nodeId, words),
      goAhead: async (mode) => {
        const t = messages(chatMessages).proposal;
        const went = await goAhead(nodeId, mode).catch((error: unknown) => (console.warn("the chat's mode is not changed", error), "mode" as const));
        if (went === "mode") toastError(messages(chatMessages).mode.failed, { next: t.notYet });
        return went === "done";
      },
      putAside: () => putQuestionAside(nodeId),
      setModel: (model) => void setChatModel(nodeId, model),
      setEffort: (effort) => void setChatEffort(nodeId, effort),
      setSwitch: (name, value) => void setChatSwitch(nodeId, name, value),
      goOnWithout: () => answerRefusal(nodeId, startWithout),
      tryPicksAgain: () => answerRefusal(nodeId, applyChoices),
      setMode: (mode) => {
        const t = messages(chatMessages).mode;
        setChatMode(nodeId, mode).then(
          (done) => void (done || toastError(t.failed)),
          (error: unknown) => toastError(t.failed, { error }),
        );
      },
      answer: (approvalId, decision) => answerApproval(nodeId, approvalId, decision),
      answerQuestion: (requestId, answers) => answerQuestion(nodeId, requestId, answers),
      dismissQuestion: (question) => dismissQuestion(nodeId, question),
      sendSecret: (requestId, answer) => sendSecret(nodeId, requestId, answer),
      filesBack: (messageId) =>
        rewindable(chatOf(nodeId))[messageId]?.files
          ? async () => {
              // Never offered where the engine would refuse, the archived chats' folders read first.
              await readForRestore();
              const block = restoreBlockOf(payload.engine?.threadId ?? "");
              return block ? { ok: false as const, message: "", reason: block } : restoreListOfChat(nodeId, messageId);
            }
          : null,
      goBack: async (messageId, shown, restoreFiles) => {
        const { done, aside, unrestored } = await rewindChat(nodeId, messageId, { shown, restoreFiles });
        if (unrestored.length > 0) toast.warning(messages(chatMessages).back.unrestored(unrestored.join(", ")));
        // Something was written meanwhile: the message's words go after it, never lost.
        if (aside) chatStore.getState().setDraft(nodeId, `${chatStore.getState().drafts[nodeId] ?? ""}\n\n${aside}`);
        return done;
      },
      openStep: (stepId) => showStep(nodeId, stepId),
      openFile: (path, line) => {
        const threadId = payload.engine?.threadId;
        if (!threadId) return;
        openChatView(nodeId);
        showFile({ threadId, path, line });
      },
      openTurn: (turn) => {
        // The app's older view has its changes beside the chat, not in a page.
        if (CHAT_VIEW === "own") return openBeside(nodeId, "changes", turn);
        const threadId = payload.engine?.threadId;
        const changed = turnsOf(chatOf(nodeId)).find((one) => one.turn === turn);
        if (!threadId || changed?.status !== "ready") return sayChangesGone();
        openChatView(nodeId);
        showTurn({ threadId, runId: changed.runId });
      },
      retry: () => retryChat(nodeId, payload),
      unarchive: () => takeOut(payload.engine?.threadId ?? ""),
      close: () => closeCards([nodeId]),
      queue: {
        edit: (runId, text, files) => editQueued(nodeId, runId, text, files),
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
