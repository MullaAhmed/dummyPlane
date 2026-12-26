/**
 * Which of a thread's requests the Chat view's client may answer, and how (N6 of the review of f09e28b7). An ordinary
 * approval of the engine's, or a question the agent asks: yes. dummyPlane's own guard's question (a delete outside the
 * chat's folder, a tool of the engine that writes outside it): allowed only in dummyPlane's own window, where the person
 * sees whose it is (`guarded`, `./requests.ts`); a script on the client's page could otherwise say yes for them. One
 * whose words are not here yet may be the guard's: the engine stores a request, then its words. A request not found among
 * those that wait: no, whatever it is. A No always goes: nothing runs by it. The Library's setup approval is dummyPlane's
 * own dialog, never a request the engine holds, so the client never reaches it.
 */
import { fromOutside, isNo, pendingRequests, type ThreadRequests } from "./requests";

export type Respondable = "ok" | "guarded" | "wordless" | "unknown";

export function respondable(thread: ThreadRequests, requestId: string, decision: unknown): Respondable {
  if (isNo(decision)) return "ok";
  const { approvals, questions } = pendingRequests(thread);
  const approval = approvals.find((one) => one.requestId === requestId);
  if (approval) return fromOutside(approval, decision);
  return questions.some((one) => one.requestId === requestId) ? "ok" : "unknown";
}

