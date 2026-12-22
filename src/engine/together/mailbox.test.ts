import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatStore } from "../chatStore";
import { emptyChat, type ChatMessage, type ChatState } from "../reducer";
import { forgetLetters, leave } from "./mailbox";
import { senderOf } from "./sender";

/** The app's mailbox, as mailbox.rs keeps it, and the hook's news of what it handed over. */
const app = vi.hoisted(() => ({ box: new Map<string, { id: string; text: string }[]>(), handed: undefined as undefined | ((handed: { nodeId: string; ids: string[] }) => void) }));
vi.mock("@/ipc/engine", () => ({
  enginePostLetter: vi.fn(async (nodeId: string, id: string, text: string) => void app.box.set(nodeId, [...(app.box.get(nodeId) ?? []).filter((one) => one.id !== id), { id, text }])),
  engineTakeLetters: vi.fn(async (nodeId: string) => {
    const taken = app.box.get(nodeId) ?? [];
    app.box.delete(nodeId);
    return taken;
  }),
  onLettersHanded: vi.fn(async (handler: (handed: { nodeId: string; ids: string[] }) => void) => {
    app.handed = handler;
    return () => undefined;
  }),
}));

/** The hook hands over whatever waits after a call that ran. */
function hookRuns(nodeId: string) {
  const taken = app.box.get(nodeId) ?? [];
  app.box.delete(nodeId);
  if (taken.length > 0) app.handed?.({ nodeId, ids: taken.map((one) => one.id) });
  return taken.map((one) => one.text);
}

const withRun = (status: string): ChatState => ({ ...emptyChat, launched: true, runs: { r1: { id: "r1", ordinal: 1, status, begun: true } } });
const chatIs = (status: string) => chatStore.setState({ chats: { n1: withRun(status) }, links: {} });
const settled = () => vi.waitFor(() => undefined).then(() => new Promise((resolve) => setTimeout(resolve, 0)));

describe("a line for a chat at work", () => {
  const send = vi.fn(async () => undefined);
  beforeEach(() => {
    app.box.clear();
    send.mockClear();
    forgetLetters();
    chatIs("running");
  });
  afterEach(() => forgetLetters());

  it("is handed to it by its hook after its next step, never sent as a message", async () => {
    const line = "[dummyPlane] Message from Robin (a linked agent; answer with message_agent only if it calls for an answer): check b.txt";
    const { outcome } = await leave("n1", "m1", line, send);
    expect(hookRuns("n1")).toEqual([line]);
    await expect(outcome).resolves.toBe("handed");
    // The feed shows it in the run that read it, as Robin's message, not the person's.
    const shown = chatStore.getState().chats.n1.entries.find((entry) => entry.id === "m1");
    expect(shown).toMatchObject({ kind: "message", by: "agent", handed: true, run: 1 });
    expect(senderOf(shown as ChatMessage)).toMatchObject({ from: "agent", what: "message", name: "Robin", text: "check b.txt" });
    chatIs("completed");
    await settled();
    expect(send).not.toHaveBeenCalled();
  });

  it("goes as a message when the turn ends before another step", async () => {
    const { outcome } = await leave("n1", "m1", "hi", send);
    chatIs("completed");
    await expect(outcome).resolves.toBe("sent");
    expect(send).toHaveBeenCalledOnce();
    expect(app.box.size).toBe(0);
  });

  it("is held, not sent, when its turn is stopped, and handed over once the chat works again", async () => {
    const { outcome } = await leave("n1", "m1", "hi", send);
    chatIs("interrupted");
    await expect(outcome).resolves.toBe("held");
    expect(send).not.toHaveBeenCalled();
    expect(app.box.size).toBe(0);
    // The person lets it go on: a new turn, and the letter waits for its first step.
    chatStore.setState({ chats: { n1: { ...withRun("interrupted"), runs: { ...withRun("interrupted").runs, r2: { id: "r2", ordinal: 2, status: "running", begun: true } } } }, links: {} });
    await vi.waitFor(() => expect(app.box.get("n1")?.map((one) => one.id)).toEqual(["m1"]));
    expect(hookRuns("n1")).toEqual(["hi"]);
    expect(send).not.toHaveBeenCalled();
  });

  it("is handed once, by the hook or as a message, never both", async () => {
    const { outcome } = await leave("n1", "m1", "hi", send);
    // The hook takes it as the turn ends.
    expect(hookRuns("n1")).toEqual(["hi"]);
    chatIs("completed");
    await settled();
    await expect(outcome).resolves.toBe("handed");
    expect(send).not.toHaveBeenCalled();
  });
});
