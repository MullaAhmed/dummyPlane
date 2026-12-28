// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reflectQuestion } from "@/agents/textQuestions";
import { chatStore } from "@/engine/chatStore";
import { emptyChat, type ChatEntry, type ChatState } from "@/engine/reducer";
import { deciderWaitsStore } from "@/store/deciderWaits";
import { nodesStore } from "@/store/nodes";
import { putQuestionAside, setTextQuestion, textQuestionsStore } from "@/store/textQuestions";
import { answerAsk, askOf, onAsks } from "./asks";
import { agentsMessage, wordsMessage } from "./bridge";

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" } }));
const engine = vi.hoisted(() => ({ sendChat: vi.fn(async (_nodeId: string, _words: string) => true) }));
vi.mock("@/engine/chatSession", async (original) => ({ ...(await original<typeof import("@/engine/chatSession")>()), sendChat: engine.sendChat }));

const say = (id: string, text: string) => ({ kind: "message", id, role: "assistant", text, streaming: false, run: 1, at: 1 }) as ChatEntry;
const nodeOf = (threadId: string) => (threadId === "t" ? "a" : undefined);
/** The chat's last reply is `text`, read as the engine's chats are. */
function reply(text: string, id = "m1") {
  const chat = { ...emptyChat, launched: true, entries: [say(id, text)] } as ChatState;
  chatStore.setState({ chats: { a: chat } });
  reflectQuestion("a", chat);
}
const told = () => agentsMessage().agents.find((one) => one.threadId === "t") as { asks?: unknown; plan?: true } | undefined;

beforeEach(() => {
  engine.sendChat.mockReset().mockResolvedValue(true);
  nodesStore.setState({ nodes: { a: { kind: "terminal", workspaceId: "w", payload: { agent: "claude", name: "Batman", engine: { threadId: "t", model: "m", launched: true } } } } as never });
});
afterEach(() => {
  reflectQuestion("a", emptyChat);
  localStorage.clear();
  nodesStore.setState({ nodes: {} });
  chatStore.setState({ chats: {} });
  textQuestionsStore.setState({ asks: {}, aside: [] });
  deciderWaitsStore.setState({ autonomous: {} });
});

describe("a question a reply only ends on, in the Chat view", () => {
  it("is told with its thread, and with the card's own words", () => {
    reply("All is in.\n\nShould I push it?");
    expect(told()?.asks).toEqual({ key: "m1", part: "Should I push it?", yesOrNo: true });
    expect(wordsMessage().asks).toMatchObject({ title: "Asks you", aside: "No answer needed" });
    reply("All is in.", "m2");
    expect(told()?.asks).toBeUndefined();
  });

  it("is not told while the Decider answers for the person", () => {
    reply("Should I push it?");
    deciderWaitsStore.setState({ autonomous: { a: true } });
    expect(askOf("a")).toBeUndefined();
  });

  it("put aside on the card is gone in the page, and the other way round", async () => {
    const heard = vi.fn();
    const off = onAsks(heard);
    reply("Should I push it?");
    putQuestionAside("a");
    expect(told()?.asks).toBeUndefined();
    reply("Which branch?", "m2");
    heard.mockClear();
    expect(await answerAsk({ threadId: "t", key: "m2", answer: "aside" }, nodeOf)).toBeNull();
    expect(textQuestionsStore.getState()).toMatchObject({ asks: {}, aside: ["m1", "m2"] });
    expect(heard).toHaveBeenCalled();
    expect(engine.sendChat).not.toHaveBeenCalled();
    off();
  });

  it("is answered in the app's words, and only the question asked now", async () => {
    reply("Should I push it?");
    expect(await answerAsk({ threadId: "t", key: "m1", answer: "yes" }, nodeOf)).toBeNull();
    expect(engine.sendChat.mock.calls).toEqual([["a", "Yes"]]);
    for (const said of [{ threadId: "t", key: "older", answer: "yes" }, { threadId: "x", key: "m1", answer: "yes" }, { threadId: "t", key: "m1", answer: "rm -rf" }, null, "yes"]) expect(await answerAsk(said, nodeOf)).toBeNull();
    reply("Which branch?", "m2");
    await answerAsk({ threadId: "t", key: "m2", answer: "yes" }, nodeOf);
    expect(engine.sendChat).toHaveBeenCalledTimes(1);
  });

  it("says why when the answer did not go", async () => {
    reply("Should I push it?");
    engine.sendChat.mockImplementation(async () => {
      chatStore.getState().update("a", (chat) => ({ ...chat, errors: ["dispatch refused"] }));
      return false;
    });
    expect(await answerAsk({ threadId: "t", key: "m1", answer: "no" }, nodeOf)).toEqual({ dp: "notSent", threadId: "t", key: "m1", why: "dispatch refused" });
  });
});

it("tells the page that a chat's plan is ready, which is no question on its card", () => {
  setTextQuestion("a", { question: "Its plan is ready", part: "Its plan is ready", since: 1, key: "plan-1", plan: true });
  expect(told()).toMatchObject({ plan: true });
  expect(told()?.asks).toBeUndefined();
  setTextQuestion("a", null);
  expect(told()).not.toHaveProperty("plan");
});
