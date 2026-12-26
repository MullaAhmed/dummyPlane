/**
 * Which of a thread's requests the Chat view's client may answer (N6 of the review of f09e28b7). An ordinary approval
 * of the engine's, or a question the agent asks: yes. dummyPlane's own guard's question (a delete outside the chat's
 * folder, a tool of the engine that writes outside it): only in dummyPlane's own window, where the person sees whose it
 * is (`guarded`, `./requests.ts`); a script on the client's page could otherwise say yes for them. A request not found
 * among those that wait: no, whatever it is. One whose words are not here yet may be the guard's: it can be declined alone. The Library's setup approval is dummyPlane's own dialog, never a request
 * the engine holds, so the client never reaches it.
 */
import { pendingRequests, type ThreadRequests } from "./requests";

export type Respondable = "ok" | "wordless" | "guarded" | "unknown";

export function respondable(thread: ThreadRequests, requestId: string): Respondable {
  const { approvals, questions } = pendingRequests(thread);
  const approval = approvals.find((one) => one.requestId === requestId);
  if (approval) return approval.guarded ? "guarded" : approval.wordless ? "wordless" : "ok";
  return questions.some((one) => one.requestId === requestId) ? "ok" : "unknown";
}

