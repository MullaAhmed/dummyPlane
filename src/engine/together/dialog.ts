/**
 * What a chat waits on, shaped as the dialog a parent or a Decider reads on a terminal's screen, so that the one policy
 * on what they may pick (`parentMayPick`) holds for both. A pick is an answer to the engine, never a key.
 */
import type { ReadDialog } from "@/agents/parentControl";
import { GUARD_MARKER } from "@/agents/dialogScreen";
import { approvalText } from "../approvalText";
import type { Approval, Question } from "../requests";
import { answerApproval, answerAsked, type Asked } from "./asks";

export interface ChatDialog {
  read: ReadDialog;
  /**
   * Why only the user answers, whatever is picked: a secret, a request whose words are not all there to read, or one
   * that takes typing or ticking.
   */
  users?: "secret" | "unread" | "several";
  /** A command the delete guard has not read: a Yes is the user's. */
  unvetted: boolean;
  /** Answers with option `index`; `more` when another question of the same request follows. */
  pick(index: number): Promise<"done" | "more">;
}

/** The answers picked so far of a request with several questions, by request id. */
const drafts = new Map<string, Record<string, unknown>>();

/** `guarded`: the delete guard itself asks. */
const isGuarded = (approval: Approval) => (approval as Approval & { guarded?: boolean }).guarded === true || (approval.prompt ?? "").includes(GUARD_MARKER);

function ofApproval(approval: Approval): ChatDialog {
  const { text, cut, hidden } = approvalText(approval.prompt ?? "");
  const title = `${approval.requestKind}${approval.from ? ` (${approval.from})` : ""}`;
  const question = "Do you want to proceed?";
  const options = ["1. Yes", "2. No"];
  return {
    read: {
      dialog: { kind: "permission", title, detail: text, question, options, selected: 0 },
      lines: [title, ...text.split(/\r?\n/), question, ...options],
      guard: isGuarded(approval),
      id: approval.requestId,
    },
    ...(!approval.prompt || cut || hidden.length > 0 ? { users: "unread" as const } : {}),
    // Until the engine's chats run the delete guard, no command of theirs has been read by it.
    unvetted: approval.requestKind === "command",
    pick: async (index) => {
      // Never for the rest of the chat: this once, or no.
      await answerApproval(approval, index === 0 ? "accept" : "decline");
      return "done";
    },
  };
}

function ofQuestion(request: Question): ChatDialog {
  const drafted = drafts.get(request.requestId) ?? {};
  const at = request.questions.findIndex((one) => !(one.id in drafted));
  const asked = request.questions[Math.max(at, 0)];
  const options = asked.options.map((option, n) => `${n + 1}. ${option.label}`);
  const title = `${asked.header}${request.from ? ` (${request.from})` : ""}`;
  return {
    read: {
      dialog: { kind: "question", title, question: asked.question, options, selected: 0 },
      lines: [title, asked.question, ...options],
      guard: false,
      id: `${request.requestId}:${asked.id}`,
    },
    ...(asked.multiSelect || options.length === 0 ? { users: "several" as const } : {}),
    unvetted: false,
    pick: async (index) => {
      const option = asked.options[index];
      const answers = { ...drafted, [asked.id]: option.value ?? option.label };
      if (request.questions.some((one) => !(one.id in answers))) {
        drafts.set(request.requestId, answers);
        return "more";
      }
      await answerAsked(request, answers);
      drafts.delete(request.requestId);
      return "done";
    },
  };
}

/** The first thing the chat waits on, an approval before a question; null when it waits on nothing. */
export function chatDialog({ approvals, questions, secrets }: Asked): ChatDialog | null {
  if (approvals.length > 0) return ofApproval(approvals[0]);
  if (questions.length > 0) return ofQuestion(questions[0]);
  const secret = secrets[0];
  if (!secret) return null;
  return {
    read: { dialog: { kind: "login", title: secret.label, options: [] }, lines: [secret.label, secret.reason], guard: false, id: secret.id },
    users: "secret",
    unvetted: false,
    pick: () => Promise.reject(new Error("A secret is the user's")),
  };
}
