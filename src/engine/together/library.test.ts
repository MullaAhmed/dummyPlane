/** What the tool-server and schedule requests send; the shapes were tried on the engine (0.1.16). */
import { describe, expect, it, vi } from "vitest";
import type { EngineConnection } from "../connection";
import { threadCommand } from "../threadCommand";
import { draftOfTask, saveTask, type ScheduledTask } from "./schedules";
import { saveToolServer, setChatTools } from "./tools";

vi.mock("../threadCommand", () => ({ threadCommand: vi.fn(() => Promise.resolve()) }));

const call = vi.fn(() => Promise.resolve({}));
const connection = { call } as unknown as EngineConnection;
const task: ScheduledTask = { id: "task", title: "Review", prompt: "Review", enabled: true, schedule: { type: "interval", everyMs: 60_000 }, projectId: "p", threadId: "t", workspaceStrategy: { type: "root" }, modelSelection: { instanceId: "claudeAgent", model: "m" }, runtimeMode: "approval-required", interactionMode: "default", nextRunAt: null, lastRunAt: null, lastRunStatus: "never", lastRunError: null };

describe("dummyPlane's own server", () => {
  it("is never removed, changed nor switched off", async () => {
    await expect(saveToolServer(connection, "dummyplane", null)).rejects.toThrow();
    expect(call).not.toHaveBeenCalled();
    await setChatTools("t", { mcpServers: { dummyplane: false, tracker: false }, skills: { review: false } });
    expect(threadCommand).toHaveBeenCalledWith("t", { type: "thread.tool-overrides.set", toolOverrides: { mcpServers: { tracker: false }, skills: { review: false } } });
  });
});

describe("saving a task", () => {
  it("unbinds a chat that was cleared, and keeps its mode", async () => {
    await saveTask(connection, { ...draftOfTask(task), threadId: "", threadMode: "new_thread" });
    expect(call).toHaveBeenCalledWith("scheduledTasks.upsert", expect.objectContaining({ id: "task", requireExisting: true, unbindThread: true, runtimeMode: "approval-required" }));
  });

  it("sends nothing for a time it cannot run at", async () => {
    call.mockClear();
    await expect(saveTask(connection, { ...draftOfTask(task), everyMinutes: "0" })).rejects.toThrow();
    expect(call).not.toHaveBeenCalled();
  });
});
