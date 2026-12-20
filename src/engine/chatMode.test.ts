// @vitest-environment happy-dom
/** A chat's mode: the engine's words for it, never full access, and a picker's change told to the engine. */
import { beforeAll, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { nodesStore, terminalOf } from "@/store/nodes";
import { modeSettings, setChatMode, stricter } from "./chatMode";
import { chatStore } from "./chatStore";
import { emptyChat } from "./reducer";
import { threadCommand } from "./threadCommand";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("./threadCommand", () => ({ threadCommand: vi.fn(() => Promise.resolve()) }));

const held = () => terminalOf(nodesStore.getState().nodes.ada)!.engine!.mode;

beforeAll(async () => {
  mockIPC(() => undefined);
  await nodesStore.getState().create("ada", { workspaceId: "w1", kind: "terminal", payload: { title: "Ada", name: "Ada", agent: "claude", cwd: "C:/code", shell: "default", command: "", engine: { threadId: "t-ada", model: "m" } } });
});

describe("a chat's mode", () => {
  it("asks when none is kept, and no mode is full access", () => {
    expect(modeSettings()).toEqual({ runtimeMode: "approval-required", interactionMode: "default" });
    expect((["plan", "asks", "edits", "auto"] as const).map((mode) => modeSettings(mode).runtimeMode)).toEqual(["approval-required", "approval-required", "auto-accept-edits", "auto"]);
    expect(modeSettings("plan").interactionMode).toBe("plan");
    expect(stricter("auto", "edits")).toBe("edits");
    expect(stricter("plan", "auto")).toBe("plan");
  });

  it("is kept on the card and told to a launched chat, and stays as it was when the engine refuses", async () => {
    expect(await setChatMode("ada", "auto")).toBe(true);
    expect(threadCommand).not.toHaveBeenCalled();
    chatStore.setState({ chats: { ada: { ...emptyChat, launched: true } } });
    expect(await setChatMode("ada", "edits")).toBe(true);
    expect(vi.mocked(threadCommand).mock.calls).toEqual([["t-ada", { type: "thread.runtime-mode.set", runtimeMode: "auto-accept-edits" }], ["t-ada", { type: "thread.interaction-mode.set", interactionMode: "default" }]]);
    vi.mocked(threadCommand).mockRejectedValueOnce(new Error("no"));
    expect(await setChatMode("ada", "plan")).toBe(false);
    expect(held()).toBe("edits");
  });
});
