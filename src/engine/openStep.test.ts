import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { chatStore } from "./chatStore";
import { openStep, stepFailed } from "./chatView";
import { applyItem, emptyChat } from "./reducer";
import { FakeConnection } from "./ported/fakeConnection";
import type { EngineConnection } from "./connection";

vi.mock("./toolResult", () => ({
  detailOf: (step: { type: string; input?: unknown; output?: unknown }) => (step.output === undefined ? null : { kind: "text", text: `${step.type}:${String(step.input)}:${JSON.stringify(step.output)}` }),
  failed: (result: unknown) => JSON.stringify(result).includes("bad"),
}));

const held = (payload: Record<string, unknown>) => {
  const item = { kind: "event", sequence: 5, event: { type: "turn-item.updated", payload: { id: "s1", runId: "r1", ordinal: 1, status: "completed", title: "x", ...payload } } };
  return applyItem(emptyChat, item);
};
let connection: FakeConnection;
let call: MockInstance<FakeConnection["call"]>;
const open = (payload: Record<string, unknown>, live: EngineConnection | null = connection) => openStep("t1", held(payload), "s1", live);

beforeEach(() => {
  connection = new FakeConnection();
  call = vi.spyOn(connection, "call");
});
afterEach(() => chatStore.setState({ chats: {}, links: {}, drafts: {} }));

describe("opening a step", () => {
  it("shows what the chat already holds, without asking the engine", async () => {
    await expect(open({ type: "command_execution", input: "ls", output: "a.ts" })).resolves.toEqual({ kind: "text", text: 'command_execution:ls:"a.ts"' });
    expect(call).not.toHaveBeenCalled();
  });

  it("asks the engine for an output it held back", async () => {
    call.mockResolvedValueOnce({ item: { id: "s1", type: "command_execution", input: "ls", output: "all of it" } });
    await expect(open({ type: "command_execution", input: "ls", output: "all…", outputOmitted: true })).resolves.toEqual({ kind: "text", text: 'command_execution:ls:"all of it"' });
    expect(call).toHaveBeenCalledWith("orchestration.getTurnItem", { threadId: "t1", itemId: "s1" });
  });

  it("shows the part it holds when the engine is out of reach, or no longer has the step", async () => {
    const part = { kind: "text", text: 'command_execution:ls:"all…"' };
    const step = { type: "command_execution", input: "ls", output: "all…", outputOmitted: true };
    await expect(open(step, null)).resolves.toEqual(part);
    call.mockRejectedValueOnce(new Error("gone"));
    await expect(open(step)).resolves.toEqual(part);
    call.mockResolvedValueOnce({ item: null });
    await expect(open(step)).resolves.toEqual(part);
  });

  it("gives a search its results, and has nothing for a step it does not know", async () => {
    await expect(open({ type: "file_search", pattern: "x", results: [{ path: "a.ts" }] })).resolves.toEqual({ kind: "text", text: 'file_search:x:[{"path":"a.ts"}]' });
    await expect(openStep("t1", emptyChat, "nope", connection)).resolves.toBeNull();
  });
});

describe("a step that failed", () => {
  it("is one by the engine's word, by its result, and not while it runs", () => {
    expect(stepFailed(held({ type: "dynamic_tool", status: "failed" }), "s1")).toBe(true);
    expect(stepFailed(held({ type: "dynamic_tool", output: { bad: 1 } }), "s1")).toBe(true);
    expect(stepFailed(held({ type: "dynamic_tool", output: { good: 1 } }), "s1")).toBe(false);
    expect(stepFailed(held({ type: "command_execution", outputIndicatesFailure: true, outputOmitted: true }), "s1")).toBe(true);
    expect(stepFailed(held({ type: "dynamic_tool", status: "running", output: { bad: 1 } }), "s1")).toBe(false);
    expect(stepFailed(emptyChat, "s1")).toBe(false);
  });
});
