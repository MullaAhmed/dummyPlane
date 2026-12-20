/*
 * Cases ported from T3 Code v0.1.16, packages/client-runtime/src/state/threadRequests.test.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { describe, expect, it, vi } from "vitest";
import { keptDrafts, pendingRequests, sendAfterDeclining, sendFeedback, type Approval, type Drafts, type Respond, type ThreadRequests } from "../requests";
import { buildPendingUserInputAnswers, togglePendingUserInputOptionSelection } from "./pendingUserInput";

const live = { type: "live", providerSessionId: "session-1" };
const asked = (id: string, kind: string, responseCapability: unknown = live, status = "pending") => ({
  id,
  nodeId: `node-${id}`,
  kind,
  status,
  responseCapability,
  createdAt: "2026-06-20T00:00:00.000Z",
});
const promptItem = (requestId: string, prompt: string) => ({ id: `item-${requestId}`, type: "approval_request", requestId, requestKind: "command", prompt });
const questionItem = (requestId: string, responseMode?: "message") => ({
  id: `item-${requestId}`,
  type: "user_input_request",
  requestId,
  ...(responseMode ? { responseMode } : {}),
  questions: [
    {
      id: "next",
      header: "Next",
      question: "What should happen next?",
      required: true,
      allowCustomAnswer: false,
      options: [{ label: "Continue", value: "  continue  ", description: "Resume work" }],
    },
  ],
});
const thread = (runtimeRequests: unknown[], turnItems: unknown[] = []): ThreadRequests => ({ threadId: "thread-1", runtimeRequests, turnItems });
const approval = (requestId: string): Approval => ({ requestId, threadId: "thread-1", requestKind: "command", supportsFeedback: true });
const taken = () => vi.fn<Respond>(async () => true);

describe("what the agent waits on the person for", () => {
  it("neither offers nor declines an approval the agent can no longer answer", async () => {
    const gone = { type: "not_resumable", reason: "The process ended" };
    // Not the person's to allow, or too broken to tell what would be allowed. A newer engine may send any of these.
    const notOffered = [asked("r-auth", "auth_refresh"), asked("r-tool", "dynamic_tool_call"), asked("r-mute", "command", null), asked("q-blank", "user_input"), null, "noise", {}];
    const { approvals, questions } = pendingRequests(
      thread([asked("r-live", "command"), asked("r-gone", "command", gone), ...notOffered], [null, {}, promptItem("r-live", "git push"), promptItem("r-gone", "rm -rf build")]),
    );
    expect(questions).toEqual([]);
    expect(approvals.map((a) => [a.requestId, a.prompt])).toEqual([["r-live", "git push"]]);
    const respond = taken();
    const send = vi.fn();
    expect(await sendAfterDeclining(approvals, respond, send)).toBe(true);
    expect(respond.mock.calls.map(([a]) => a.requestId)).toEqual(["r-live"]);
    expect(send).toHaveBeenCalledOnce();
  });

  // Ours: the shape the real engine sends for a question of dummyPlane's delete guard (2026-12-20).
  it("says why an approval is asked, and marks the guard's own as the person's alone", () => {
    const because = (id: string, reason: string) => ({ ...promptItem(id, "rm -rf ../other"), reason });
    const { approvals } = pendingRequests(
      thread([asked("r-guard", "command"), asked("r-why", "command"), asked("r-plain", "command")], [because("r-guard", "[dummyPlane-guard] It leaves the folder"), because("r-why", "A rule asks"), promptItem("r-plain", "ls")]),
    );
    expect(approvals.map(({ requestId, reason, guarded }) => [requestId, reason, guarded])).toEqual([
      ["r-guard", "It leaves the folder", true],
      ["r-why", "A rule asks", undefined],
      ["r-plain", undefined, undefined],
    ]);
  });

  it("declines every pending approval before a message is sent", async () => {
    let answer: (value: boolean) => void = () => {};
    const first = new Promise<boolean>((resolve) => (answer = resolve));
    const respond = vi.fn<Respond>(async (a) => (a.requestId === "r-1" ? first : true));
    const send = vi.fn();
    const sent = sendAfterDeclining([approval("r-1"), approval("r-2")], respond, send);
    // A failure is the `await` below's to report, not the run's as one nobody caught.
    sent.catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(send).not.toHaveBeenCalled();
    answer(true);
    expect(await sent).toBe(true);
    expect(respond.mock.calls.map(([a, decision]) => [a.requestId, decision])).toEqual([
      ["r-1", "decline"],
      ["r-2", "decline"],
    ]);
    expect(send).toHaveBeenCalledOnce();
  });

  it("does not send the message when a decline fails", async () => {
    const send = vi.fn();
    expect(await sendAfterDeclining([approval("r-1")], async () => false, send)).toBe(false);
    // An engine out of reach rejects rather than answers: the message stays unsent all the same.
    const unreachable: Respond = async () => Promise.reject(new Error("engine out of reach"));
    expect(await sendAfterDeclining([approval("r-1")], unreachable, send).catch(() => false)).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });

  it("gives feedback, trimmed, to the shown request only", async () => {
    const respond = taken();
    const shown = approval("r-2");
    expect(await sendFeedback(shown, "  Safer please.  ", respond)).toBe(true);
    expect(respond.mock.calls).toEqual([[shown, "decline", "Safer please."]]);
    // Nothing to say, or an agent that takes no words with a refusal: the request stays to be answered.
    expect(await sendFeedback(shown, "   ", respond)).toBe(false);
    expect(await sendFeedback({ ...shown, supportsFeedback: false }, "Safer please.", respond)).toBe(false);
    expect(respond).toHaveBeenCalledOnce();
  });

  it("offers a sub-agent's approval under the sub-agent's name, to be answered on its own thread", () => {
    const { approvals } = pendingRequests(thread([asked("r-own", "command")], [promptItem("r-own", "git status")]), [
      {
        threadId: "thread-child",
        name: "Reviewer",
        runtimeRequests: [asked("r-child", "file-change"), asked("r-old", "command", live, "resolved")],
        turnItems: [promptItem("r-child", "Edit src/app.ts")],
      },
    ]);
    expect(approvals).toHaveLength(2);
    const own = approvals.find((a) => a.requestId === "r-own");
    expect(own?.threadId).toBe("thread-1");
    expect(own?.from).toBeUndefined();
    expect(approvals.find((a) => a.requestId === "r-child")).toMatchObject({ threadId: "thread-child", from: "Reviewer", requestKind: "file-change", prompt: "Edit src/app.ts" });
  });

  it("keeps a question answerable after the agent's process ended, when the answer goes as a message", () => {
    const pending = pendingRequests(thread([asked("q-message", "user_input", { type: "message" }), asked("q-live", "user_input")], [questionItem("q-message", "message"), questionItem("q-live")]));
    expect(pending.approvals).toEqual([]);
    expect(pending.questions.map((q) => [q.requestId, q.viaMessage])).toEqual([
      ["q-message", true],
      ["q-live", false],
    ]);
    const { questions } = pending.questions[0]!;
    const picked = togglePendingUserInputOptionSelection(questions[0]!, undefined, "  continue  ");
    expect(buildPendingUserInputAnswers(questions, { next: picked })).toEqual({ next: "  continue  " });
  });

  it("keeps a half-written answer through updates, and drops it once its request is settled", () => {
    const items = [questionItem("q-1", "message"), questionItem("q-2", "message")];
    const waiting = (first: string) => pendingRequests(thread([asked("q-1", "user_input", { type: "message" }, first), asked("q-2", "user_input", { type: "message" })], items));
    const drafts: Drafts = { "q-1": { next: { customAnswer: "Half typed" } }, "q-2": { next: { selectedOptionValues: ["  continue  "] } } };
    expect(keptDrafts(drafts, waiting("pending"))).toEqual(drafts);
    expect(keptDrafts(keptDrafts(drafts, waiting("pending")), waiting("pending"))).toEqual(drafts);
    for (const settled of ["resolved", "cancelled", "expired"]) {
      expect(keptDrafts(drafts, waiting(settled))).toEqual({ "q-2": drafts["q-2"] });
    }
  });
});
