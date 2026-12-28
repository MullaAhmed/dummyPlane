import { approvalText } from "@/engine/approvalText";
import { secretsAsked } from "@/engine/chatAnswers";
import { waitingOn } from "@/engine/chatView";
import type { ChatState } from "@/engine/reducer";
import { engineMessages } from "@/engine/messages";
import { messages } from "@/i18n";
import type { AgentActivity } from "@/store/agentActivity";
import type { TerminalStatus } from "@/store/terminalStatus";
import type { TerminalReport } from "@/nodes/types";
import type { TextQuestion } from "@/store/textQuestions";
import { homeMessages } from "./messages";

/*
 * What an agent that needs the person asks, in its own words, for Home's list. Only read: Home answers nothing, its one
 * button leads to the agent, where the whole of it is.
 */

export interface Ask {
  /** What kind of thing it is: "Wants to run a command". */
  head: string;
  /** The command, the question, the error; "" when it gave none. */
  words: string;
  /** The words are a command or a path, set in the code face. */
  code: boolean;
  /** Which word the button that leads to the agent takes. */
  go: "review" | "answer" | "open";
}

export interface AskInput {
  /** It failed; else it waits. */
  failed: boolean;
  status: TerminalStatus | undefined;
  /** As the person reads it (`useActivities`). */
  activity: AgentActivity | undefined;
  report: TerminalReport | undefined;
  /** Its chat, while this run holds it. */
  chat: ChatState | undefined;
  textAsk: TextQuestion | undefined;
}

/** A request's words, with the characters a screen would not draw named, as its card names them. */
const shown = (prompt: string | undefined) => (prompt ? approvalText(prompt).text : "");

function failure({ status, activity, report }: AskInput): Ask {
  const t = messages(homeMessages).asks;
  const notStarted = status?.state === "error";
  const words = activity?.failed || (status?.state === "error" ? status.message : "") || report?.summary || "";
  return { head: notStarted ? t.notStarted : activity?.failed === undefined && report?.status === "failed" ? t.reportedFailure : t.failed, words, code: false, go: "open" };
}

function fromChat(chat: ChatState): Ask | undefined {
  const t = messages(engineMessages).approval;
  const { approvals, questions } = waitingOn("", chat);
  const approval = approvals[0];
  if (approval) {
    const head = approval.requestKind === "command" ? t.command : approval.requestKind === "file-change" ? t.fileChange : t.other;
    return { head, words: shown(approval.prompt), code: true, go: "review" };
  }
  const question = questions[0]?.questions[0];
  if (question) return { head: t.question, words: question.question, code: false, go: "answer" };
  const secret = secretsAsked(chat).find(({ status }) => status === "pending");
  return secret ? { head: t.secret, words: secret.label, code: false, go: "answer" } : undefined;
}

/** A line the engine's list told of a chat not read this run ("Wants to run a command: …"), taken apart again. */
function fromLine(line: string): Ask {
  const t = messages(engineMessages).approval;
  const known: [string, boolean, Ask["go"]][] = [
    [t.command, true, "review"],
    [t.fileChange, true, "review"],
    [t.other, false, "review"],
    [t.question, false, "answer"],
    [t.secret, false, "answer"],
  ];
  for (const [head, code, go] of known) {
    if (line === head) return { head, words: "", code, go };
    if (line.startsWith(`${head}: `)) return { head, words: line.slice(head.length + 2), code, go };
  }
  return { head: messages(homeMessages).asks.waits, words: line, code: false, go: "open" };
}

export function askOf(input: AskInput): Ask {
  if (input.failed) return failure(input);
  const t = messages(homeMessages).asks;
  const approval = messages(engineMessages).approval;
  const { activity, report, chat, textAsk } = input;
  const asked = chat && fromChat(chat);
  if (asked) return asked;
  const dialog = activity?.dialog;
  if (dialog?.kind === "permission") return { head: approval.other, words: [dialog.title, dialog.detail].filter(Boolean).join(" "), code: true, go: "review" };
  if (dialog) {
    const login = dialog.kind === "login" || dialog.kind === "mcp";
    return { head: login ? t.waits : approval.question, words: dialog.question ?? dialog.title, code: false, go: login ? "open" : "answer" };
  }
  if (activity?.activity === "waiting" && textAsk?.plan && !activity.decision) return { head: textAsk.question, words: "", code: false, go: "review" };
  if (activity?.asks && textAsk) return { head: approval.question, words: textAsk.question, code: false, go: "answer" };
  if (activity?.decision) return { head: t.decision, words: activity.message ?? "", code: false, go: "review" };
  if (activity?.activity !== "waiting" && report?.status === "blocked") return { head: t.blocked, words: report.summary, code: false, go: "open" };
  return fromLine(activity?.message ?? "");
}
