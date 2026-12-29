// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { addTerminal } from "@/agents/terminals";
import { rememberScene } from "@/canvas/sceneCache";
import { addChat, CHAT_MODEL, newChatPayload, placeChatOf } from "./placeChat";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/agents/terminals", async (original) => ({ ...(await original<typeof import("@/agents/terminals")>()), addTerminal: vi.fn(async () => "n1") }));
vi.mock("@/agents/naming", () => ({ nameForNewAgent: async () => "Batman" }));
vi.mock("@/agents/launchAgent", () => ({ defaultLaunchOptions: () => ({ cwd: "C:/api", shell: "cmd", title: "", command: "" }) }));
const mocks = vi.hoisted(() => ({ warmEngine: vi.fn(), personMayStart: vi.fn(async () => true) }));
vi.mock("./link", () => ({ warmEngine: mocks.warmEngine }));
vi.mock("@/agents/personStart", () => ({ personMayStart: mocks.personMayStart }));

describe("newChatPayload", () => {
  it("is a Claude terminal node whose conversation is a thread of the engine, in the options' folder", () => {
    const payload = newChatPayload({ cwd: "C:/api", shell: "cmd", title: "", command: "" }, "Batman");
    expect(payload).toMatchObject({ agent: "claude", name: "Batman", cwd: "C:/api" });
    // No CLI session: the thread is the conversation.
    expect(payload).not.toHaveProperty("sessionId");
    expect(payload.engine?.threadId).toMatch(/^[0-9a-f-]{36}$/);
    expect(payload.engine).toMatchObject({ model: CHAT_MODEL, mode: "auto" });
  });

  it("gives each chat a thread of its own", () => {
    const options = { cwd: "C:/api", shell: "cmd" as const, title: "", command: "" };
    expect(newChatPayload(options, "A").engine?.threadId).not.toBe(newChatPayload(options, "B").engine?.threadId);
  });
});

describe("addChat", () => {
  const placed = () => vi.mocked(addTerminal).mock.lastCall![1];

  it("works in the workspace's folder, or in the one given: a worktree made for it", async () => {
    await addChat("w1", { x: 0, y: 0 });
    expect(placed()).toMatchObject({ cwd: "C:/api" });
    await addChat("w1", { x: 0, y: 0 }, { cwd: "C:/api.worktrees/login", title: "Login" });
    expect(placed()).toMatchObject({ cwd: "C:/api.worktrees/login", title: "Login", engine: { model: CHAT_MODEL } });
    // A new chat, not launched yet: the engine not having its thread says nothing of a deleted one.
    expect(placed().engine).not.toHaveProperty("launched");
  });

  it("starts the engine while the question before the chat is still asked, and places nothing when the person gives up", async () => {
    let answer!: (yes: boolean) => void;
    mocks.personMayStart.mockReturnValueOnce(new Promise<boolean>((resolve) => (answer = resolve)));
    mocks.warmEngine.mockClear();
    vi.mocked(addTerminal).mockClear();
    const placing = addChat("w1", { x: 0, y: 0 });
    // Asked, not answered: the engine is starting already.
    expect(mocks.warmEngine).toHaveBeenCalledTimes(1);
    answer(false);
    expect(await placing).toBeNull();
    expect(addTerminal).not.toHaveBeenCalled();
  });

  it("goes into the group it is given, whatever stands at the point, or into none", async () => {
    const group = (id: string, x: number) => ({ id, type: "frame", name: id, x, y: 0, width: 100, height: 100, isDeleted: false, customData: { dummyplane: { kind: "group", role: "backend", pantheon: "marvel" } } });
    rememberScene("w2", [group("here", 0), group("asked", 500)] as never, {} as never, {}, []);
    const groupOfCard = () => vi.mocked(addTerminal).mock.lastCall![3];
    await placeChatOf("w2", { x: 50, y: 50 }, { cwd: "C:/api", threadId: "t1" });
    expect(groupOfCard()).toBe("here");
    await placeChatOf("w2", { x: 50, y: 50 }, { cwd: "C:/api", threadId: "t1", groupId: "asked" });
    expect(groupOfCard()).toBe("asked");
    await placeChatOf("w2", { x: 50, y: 50 }, { cwd: "C:/api", threadId: "t1", groupId: null });
    expect(groupOfCard()).toBeNull();
    // Gone between the look and the placing: in none, never in the one that happens to be there.
    await placeChatOf("w2", { x: 50, y: 50 }, { cwd: "C:/api", threadId: "t1", groupId: "gone" });
    expect(groupOfCard()).toBeNull();
  });

  it("goes on with the thread of a chat the engine has", async () => {
    await placeChatOf("w1", { x: 0, y: 0 }, { cwd: "C:/api", threadId: "t1" });
    expect(placed().engine).toEqual({ threadId: "t1", model: CHAT_MODEL, launched: true });
  });
});
