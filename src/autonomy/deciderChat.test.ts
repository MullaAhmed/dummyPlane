// @vitest-environment happy-dom
/** The Decider as a chat never waits on anyone: what would still ask is refused at once, each request once. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { answerChat } from "@/engine/chatSession";
import { dismissQuestion } from "@/engine/chatAnswers";
import { chatStore } from "@/engine/chatStore";
import { waitingOn } from "@/engine/chatView";
import { emptyChat } from "@/engine/reducer";
import { nodesStore } from "@/store/nodes";
import { installDeciderRefusals, isDeciderChat, REFUSED_FEEDBACK } from "./deciderChat";

vi.mock("@/engine/chatSession", () => ({ answerChat: vi.fn(() => Promise.resolve(true)) }));
vi.mock("@/engine/chatAnswers", () => ({ dismissQuestion: vi.fn(() => Promise.resolve(true)) }));
vi.mock("@/engine/chatView", () => ({ waitingOn: vi.fn(() => ({ approvals: [], questions: [] })) }));

const node = (decider: boolean, chat: boolean) => ({
  workspaceId: "w1",
  kind: "terminal",
  payload: { title: "x", agent: "claude", cwd: "C:/code", ...(decider ? { decider: true } : {}), ...(chat ? { engine: { threadId: `t-${String(decider)}`, model: "m" } } : {}) },
});

const asks = (approvals: string[], questions: string[] = []) =>
  vi.mocked(waitingOn).mockImplementation((threadId) =>
    threadId === "t-true" ? ({ approvals: approvals.map((requestId) => ({ requestId, threadId })), questions: questions.map((requestId) => ({ requestId, threadId, questions: [] })) } as never) : { approvals: [], questions: [] },
  );

beforeEach(() => {
  vi.mocked(answerChat).mockClear();
  vi.mocked(dismissQuestion).mockClear();
  nodesStore.setState({ nodes: { decider: node(true, true), agent: node(false, true), old: node(true, false) } } as never);
  chatStore.setState({ chats: { decider: emptyChat, agent: emptyChat } } as never);
});

describe("a Decider that is a chat", () => {
  it("is told apart from a Decider terminal and from any other chat", () => {
    expect([isDeciderChat("decider"), isDeciderChat("agent"), isDeciderChat("old")]).toEqual([true, false, false]);
  });

  it("refuses at once a request standing when it starts and each one put later, each once, and dismisses a question", () => {
    asks(["r1"]);
    const stop = installDeciderRefusals();
    expect(answerChat).toHaveBeenCalledWith("decider", "r1", "decline", REFUSED_FEEDBACK);
    asks(["r1", "r2"], ["q1"]);
    chatStore.setState({ chats: { ...chatStore.getState().chats, decider: { ...emptyChat } } } as never);
    expect(vi.mocked(answerChat).mock.calls.map(([, id]) => id)).toEqual(["r1", "r2"]);
    expect(dismissQuestion).toHaveBeenCalledWith("decider", expect.objectContaining({ requestId: "q1" }));
    stop();
    asks(["r3"]);
    chatStore.setState({ chats: { ...chatStore.getState().chats } } as never);
    expect(answerChat).toHaveBeenCalledTimes(2);
  });

  it("leaves another chat's requests to the person", () => {
    vi.mocked(waitingOn).mockReturnValue({ approvals: [{ requestId: "r9", threadId: "t-false" }], questions: [] } as never);
    nodesStore.setState({ nodes: { agent: node(false, true) } } as never);
    const stop = installDeciderRefusals();
    expect(answerChat).not.toHaveBeenCalled();
    stop();
  });
});
