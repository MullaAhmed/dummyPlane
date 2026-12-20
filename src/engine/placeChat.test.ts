// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { CHAT_MODEL, newChatPayload } from "./placeChat";

vi.mock("@excalidraw/excalidraw", () => ({}));

describe("newChatPayload", () => {
  it("is a Claude terminal node whose conversation is a thread of the engine, in the options' folder", () => {
    const payload = newChatPayload({ cwd: "C:/api", shell: "cmd", title: "", command: "" }, "Batman");
    expect(payload).toMatchObject({ agent: "claude", name: "Batman", cwd: "C:/api" });
    // No CLI session: the thread is the conversation.
    expect(payload).not.toHaveProperty("sessionId");
    expect(payload.engine?.threadId).toMatch(/^[0-9a-f-]{36}$/);
    expect(payload.engine?.model).toBe(CHAT_MODEL);
  });

  it("gives each chat a thread of its own", () => {
    const options = { cwd: "C:/api", shell: "cmd" as const, title: "", command: "" };
    expect(newChatPayload(options, "A").engine?.threadId).not.toBe(newChatPayload(options, "B").engine?.threadId);
  });
});
