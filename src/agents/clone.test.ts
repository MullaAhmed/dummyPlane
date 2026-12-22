import { describe, expect, it } from "vitest";
import type { TerminalPayload } from "@/nodes/types";
import { cloneTerminalPayload } from "./clone";

const claude: TerminalPayload = {
  title: "Claude · api",
  name: "Batman",
  agent: "claude",
  cwd: "C:/api",
  shell: "cmd",
  command: "",
  sessionId: "s1",
};

describe("cloneTerminalPayload", () => {
  it("keeps a chat's mode and effort, and gives it its own thread, not the source's kit nor its launch", () => {
    const chat: TerminalPayload = { ...claude, engine: { threadId: "t1", model: "m", mode: "plan", effort: "low", instance: "dp-1", launched: true } };
    const { engine } = cloneTerminalPayload(chat, "Superman");
    expect(engine).toEqual({ threadId: expect.not.stringMatching("^t1$"), model: "m", mode: "plan", effort: "low" });
    expect(cloneTerminalPayload(chat, "Flash", "asks").engine?.mode).toBe("asks");
  });

  it("keeps agent, folder and shell; gives a new name and a new conversation", () => {
    const copy = cloneTerminalPayload(claude, "Superman");
    expect(copy).toMatchObject({ title: "Claude · api", agent: "claude", cwd: "C:/api", shell: "cmd", name: "Superman" });
    expect(copy.sessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(copy.sessionId).not.toBe("s1");
  });

  it("gives no conversation to a CLI that names its own, and an id of its own to Gemini and Grok Build", () => {
    // The source's conversation is never the copy's, whichever CLI it is.
    const copy = cloneTerminalPayload({ ...claude, agent: "codex", sessionId: "thread" }, "Aquaman");
    expect(copy.sessionId).toBeUndefined();
    for (const agent of ["gemini", "grok"] as const) {
      const other = cloneTerminalPayload({ ...claude, agent, sessionId: "s1" }, "Flash");
      expect(other.sessionId, agent).toMatch(/^[0-9a-f-]{36}$/);
      expect(other.sessionId, agent).not.toBe("s1");
    }
  });
});

it("leaves the source's steps behind: they belong to its conversation (final review H1)", () => {
  const copy = cloneTerminalPayload({ ...claude, steps: [{ title: "Plan", state: "en_cours" }] }, "Superman");
  expect(copy.steps).toBeUndefined();
});

it("leaves the router's model and Remote Control behind: they were the source's", () => {
  const copy = cloneTerminalPayload({ ...claude, model: "claude-haiku-5-5", remoteControl: true }, "Superman");
  expect(copy.model).toBeUndefined();
  expect(copy.remoteControl).toBeUndefined();
});

it("copies a one-shot terminal as a plain shell: an install never runs again unasked (review)", () => {
  const install: TerminalPayload = { ...claude, agent: "custom", command: "irm https://x | iex", oneShot: true, sessionId: undefined };
  const copy = cloneTerminalPayload(install, "Superman");
  expect(copy).toMatchObject({ agent: "shell", command: "", cwd: "C:/api", shell: "cmd" });
  expect(copy.oneShot).toBeUndefined();
});

it("leaves a mission's permissions to its own agents: a copy asks as usual (review)", () => {
  const copy = cloneTerminalPayload({ ...claude, permission: "work" }, "Superman");
  expect(copy.permission).toBeUndefined();
});

it("starts a minimized terminal's copy open, with no report of its own", () => {
  const copy = cloneTerminalPayload({ ...claude, minimized: true, expandedHeight: 520, lastReport: { status: "done", summary: "Shipped" }, worksIn: { folder: "C:/code.worktrees/auth", sessionId: "s1" } }, "Superman");
  expect(copy.minimized).toBeUndefined();
  expect(copy.expandedHeight).toBeUndefined();
  expect(copy.lastReport).toBeUndefined();
  expect(copy.worksIn).toBeUndefined();
});

it("leaves a sub-agent's spawner and task behind: a copy was asked nothing", () => {
  const copy = cloneTerminalPayload({ ...claude, spawnedBy: "batman", task: "Write the tests" }, "Superman");
  expect(copy.spawnedBy).toBeUndefined();
  expect(copy.task).toBeUndefined();
});

it("leaves a manager sub-agent's marker behind: a copy was given no manager's brief", () => {
  const copy = cloneTerminalPayload({ ...claude, spawnedBy: "batman", task: "Run the release", coordinator: true }, "Superman");
  expect(copy).not.toHaveProperty("coordinator");
});

it("starts the agent of a copy itself: nothing of the source's shell stands in front of it", () => {
  const copy = cloneTerminalPayload({ ...claude, fromShell: true }, "Superman");
  expect(copy.fromShell).toBeUndefined();
  expect("fromShell" in copy).toBe(false);
});

it("copies a chat as a new empty chat on the same model: a thread of its own and no CLI session", () => {
  const chat: TerminalPayload = { ...claude, sessionId: undefined, engine: { threadId: "thread-1", model: "model-1", launched: true } };
  const copy = cloneTerminalPayload(chat, "Superman");
  expect(copy.engine?.model).toBe("model-1");
  expect(copy.engine?.threadId).toMatch(/^[0-9a-f-]{36}$/);
  expect(copy.engine?.threadId).not.toBe("thread-1");
  // The engine does not have the copy's thread yet: a missing one is no deleted chat.
  expect(copy.engine).not.toHaveProperty("launched");
  expect(copy).not.toHaveProperty("sessionId");
  // The source's own chat is left as it was.
  expect(chat.engine).toEqual({ threadId: "thread-1", model: "model-1", launched: true });
});

describe("a copy of a chat in terminal view", () => {
  const inTerminal: TerminalPayload = {
    ...claude,
    sessionId: "s1",
    permission: "edits",
    underChat: true,
    chatAside: { threadId: "t1", model: "m", mode: "auto", effort: "low", instance: "dp-1", launched: true, sessionId: "s1" },
  };

  it("is a new chat with the same model, effort and mode, and nothing of the terminal view", () => {
    const copy = cloneTerminalPayload(inTerminal, "Superman");
    expect(copy.engine).toEqual({ threadId: expect.not.stringMatching("^t1$"), model: "m", mode: "auto", effort: "low" });
    expect(copy).not.toHaveProperty("chatAside");
    expect(copy).not.toHaveProperty("underChat");
    expect(copy).not.toHaveProperty("permission");
    expect(copy.sessionId).toBeUndefined();
  });
});
