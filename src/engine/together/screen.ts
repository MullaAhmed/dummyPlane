/**
 * What dummyPlane's tools read of an agent: a terminal's screen, or a chat's last lines as plain text (its messages,
 * its steps a line each, what it waits for). The text is the agent's: untrusted, only ever handed on as data.
 */
import { terminalText } from "@/nodes/terminal/registry";
import { approvalText } from "../approvalText";
import { isEngineNode } from "../nodes";
import { activeRun, type ChatEntry, type ChatState } from "../reducer";
import { asksNow, type Asked } from "./asks";

/** How long a step's input or an approval's words may run on its line. */
const STEP = 200;
const ASKED = 2_000;

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

function linesOf(entry: ChatEntry): string[] {
  switch (entry.kind) {
    case "message":
      return entry.text.trim() ? entry.text.trim().split(/\r?\n/).map((line) => (entry.role === "user" ? `> ${line}` : line)) : [];
    case "tool": {
      const about = oneLine(entry.input ?? entry.fileName ?? "").slice(0, STEP);
      const state = entry.status === "running" ? " (running)" : entry.status === "failed" ? " (failed)" : "";
      return [`· ${entry.title ?? entry.toolName ?? entry.type}${about ? `: ${about}` : ""}${state}`];
    }
    case "notice":
      return [`– ${oneLine(entry.text)}`];
    default:
      return [];
  }
}

function waiting({ approvals, questions, secrets }: Asked): string[] {
  const from = (who?: string) => (who ? ` (${who})` : "");
  return [
    ...approvals.map((approval) => `Waiting for permission${from(approval.from)}, ${approval.requestKind}: ${oneLine(approvalText(approval.prompt ?? "").text).slice(0, ASKED)}`),
    ...questions.flatMap((question) =>
      question.questions.flatMap((one) => [`Waiting for an answer${from(question.from)}: ${oneLine(one.question)}`, ...one.options.map((option, at) => `  ${at + 1}. ${oneLine(option.label)}`)]),
    ),
    ...secrets.map((secret) => `Waiting for a secret from the user${from(secret.from)}: ${oneLine(secret.label)}`),
  ];
}

/** The last `lines` lines of a chat; "" for one with nothing said yet. */
export function chatText(chat: ChatState, lines: number, asked: Asked): string {
  // Each entry is a line at least: no more of them than the lines asked for are needed.
  const said = chat.entries.slice(-lines).flatMap(linesOf);
  const end = [...waiting(asked), ...(activeRun(chat) ? ["(working)"] : [])];
  return [...said, ...end].slice(-lines).join("\n");
}

/** `answer` of an `agentScreen`: at once for a terminal's, when it is read for a chat's. */
export const onScreen = <T>(screen: string | Promise<string>, answer: (text: string) => T): T | Promise<T> => (typeof screen === "string" ? answer(screen) : screen.then(answer));

/**
 * The last lines of node `nodeId`'s agent: at once for a terminal; a chat is read first, open or not. `unread` stands
 * for a chat that could not be read, which must not pass for an empty one.
 */
export function agentScreen(nodeId: string, lines: number, unread: string): string | Promise<string> {
  if (!isEngineNode(nodeId)) return terminalText(nodeId, lines);
  return asksNow(nodeId).then(
    ({ chat, asked }) => chatText(chat, lines, asked),
    () => unread,
  );
}
