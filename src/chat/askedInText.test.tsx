// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { askingPart, endsOnQuestion, isYesOrNo } from "@/agents/asksPerson";
import { reflectQuestion } from "@/agents/textQuestions";
import { waitingAgents } from "@/agents/waitingAgents";
import type { ChatEntry, ChatState } from "@/engine/reducer";
import { emptyChat } from "@/engine/reducer";
import { agentActivityStore, personActivities } from "@/store/agentActivity";
import { deciderWaitsStore } from "@/store/deciderWaits";
import { nodesStore } from "@/store/nodes";
import { putQuestionAside, textQuestionsStore } from "@/store/textQuestions";
import { setAnswerHold } from "@/lib/answerHold";
import { ChatBody } from "./ChatBody";
import { chatWord } from "./chatWord";
import type { ChatActions, ChatShown } from "./shown";
import { actionsOf, shownOf } from "./testShape";

// What a press does, not when it counts: that is unreadAnswers.test.tsx's.
setAnswerHold(0);

vi.mock("@excalidraw/excalidraw", () => ({}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const REPLY = "Two updates: **all** is in.\n\nMy question about the six changes is still open: the `amber` count and \"Discard\". Should I have them built?";

let root: Root | undefined;
let host: HTMLDivElement;
async function body(extra: Partial<ChatShown>, actions: Partial<ChatActions> = {}) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<ChatBody shown={shownOf(extra)} actions={{ ...actionsOf(), ...actions }} />));
}
const card = () => host.querySelector<HTMLElement>("[data-ask='text-question']");
const button = (words: string) => [...card()!.querySelectorAll("button")].find((one) => one.textContent === words);

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
  localStorage.clear();
  nodesStore.setState({ nodes: {} });
  textQuestionsStore.setState({ asks: {}, aside: [] });
  deciderWaitsStore.setState({ autonomous: {} });
  agentActivityStore.setState({ activities: {}, under: {} });
});

describe("what a reply asks", () => {
  it("is its last paragraph as it was written, with the options after it", () => {
    expect(askingPart(REPLY)).toBe('My question about the six changes is still open: the `amber` count and "Discard". Should I have them built?');
    expect(askingPart("Done.\n\nWhich one?\n\n- **A**, small\n- B")).toBe("Which one?\n\n- **A**, small\n- B");
    expect(askingPart("All done, nothing is left.")).toBeNull();
  });

  it("takes Yes or No only when one of them answers it whole", () => {
    const yesNo = (text: string) => isYesOrNo(endsOnQuestion(text)!, askingPart(text)!);
    expect(yesNo(REPLY)).toBe(true);
    expect(yesNo("Want me to push it?")).toBe(true);
    expect(yesNo("Should I push it or wait?")).toBe(false);
    expect(yesNo("Which branch do you want?")).toBe(false);
    expect(yesNo("Which branch? And should I push it?")).toBe(false);
    expect(yesNo("Should I take one of these?\n\n- A\n- B")).toBe(false);
  });
});

describe("a chat whose last reply asks", () => {
  const say = (id: string, role: "user" | "assistant", text: string) => ({ kind: "message", id, role, text, streaming: false, run: 1, at: Number(id.slice(1)) }) as ChatEntry;
  const chat = (...entries: ChatEntry[]): ChatState => ({ ...emptyChat, launched: true, entries }) as ChatState;
  const node = (payload: object = {}) => nodesStore.setState({ nodes: { a: { kind: "terminal", workspaceId: "w", payload: { agent: "claude", name: "Batman", ...payload } } } as never });
  const idle = () => agentActivityStore.setState({ activities: { a: { activity: "idle", since: 1 } } });

  it("waits on the person wherever agents are listed, and its agent's own activity stays at rest", () => {
    node();
    idle();
    reflectQuestion("a", chat(say("m1", "user", "go"), say("m2", "assistant", REPLY)));
    expect(personActivities().a).toMatchObject({ activity: "waiting", asks: true, message: "Should I have them built?" });
    expect(agentActivityStore.getState().activities.a.activity).toBe("idle");
    expect(waitingAgents(["w"], nodesStore.getState().nodes, { a: { state: "running" } }, personActivities())).toHaveLength(1);
  });

  it("asks no more once the person wrote", () => {
    node();
    idle();
    reflectQuestion("a", chat(say("m2", "assistant", REPLY)));
    reflectQuestion("a", chat(say("m2", "assistant", REPLY), say("m3", "user", "Yes")));
    expect(personActivities().a.activity).toBe("idle");
  });

  it("is not asked again once put aside, but its next question is", () => {
    node();
    idle();
    reflectQuestion("a", chat(say("m2", "assistant", REPLY)));
    putQuestionAside("a");
    reflectQuestion("a", chat());
    reflectQuestion("a", chat(say("m2", "assistant", REPLY)));
    expect(personActivities().a.activity).toBe("idle");
    reflectQuestion("a", chat(say("m4", "assistant", "Shall I push?")));
    expect(personActivities().a.activity).toBe("waiting");
  });

  it("asks nothing of the person as a sub-agent, nor while the Decider answers for them, nor over a failure", () => {
    node({ spawnedBy: "b" });
    idle();
    reflectQuestion("a", chat(say("m2", "assistant", REPLY)));
    expect(textQuestionsStore.getState().asks.a).toBeUndefined();
    node();
    reflectQuestion("a", chat());
    reflectQuestion("a", chat(say("m2", "assistant", REPLY)));
    deciderWaitsStore.setState({ autonomous: { a: true } });
    expect(personActivities().a.activity).toBe("idle");
    deciderWaitsStore.setState({ autonomous: {} });
    agentActivityStore.setState({ activities: { a: { activity: "idle", since: 1, failed: "no" } } });
    expect(personActivities().a.activity).toBe("idle");
  });
});

describe("its card", () => {
  const asks = { part: REPLY.split("\n\n")[1], yesOrNo: true };

  it("stands over the field with the question, and its foot says Waiting", async () => {
    await body({ asks });
    expect(card()!.textContent).toContain("Should I have them built?");
    expect(chatWord(shownOf({ asks }))).toEqual({ label: "Waiting", tone: "waiting" });
    expect(chatWord(shownOf({ asks, phase: "running" })).label).toBe("Working");
  });

  it("answers Yes with one press, and opens its buttons again when that did not go", async () => {
    const say = vi.fn(async () => false);
    await body({ asks }, { say });
    await act(async () => button("Yes")!.click());
    expect(say).toHaveBeenCalledWith("Yes");
    expect(button("Yes")!.disabled).toBe(false);
  });

  it("offers no Yes for another kind of question, puts the keyboard in the field, and can be put aside", async () => {
    const putAside = vi.fn();
    await body({ asks: { ...asks, yesOrNo: false } }, { say: async () => true, putAside });
    expect(button("Yes")).toBeUndefined();
    await act(async () => button("Write an answer")!.click());
    expect(document.activeElement).toBe(host.querySelector("[data-chat-field]"));
    await act(async () => button("No answer needed")!.click());
    expect(putAside).toHaveBeenCalledOnce();
  });

  it("leaves the place to a real request and to a blocked report", async () => {
    await body({ asks, blocked: { summary: "It needs a key" } });
    expect(card()).toBeNull();
    expect(host.querySelectorAll("[data-ask]")).toHaveLength(1);
  });
});
