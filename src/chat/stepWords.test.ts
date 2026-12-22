import { describe, expect, it } from "vitest";
import { applyItem, emptyChat } from "@/engine/reducer";
import type { ChatTool } from "@/engine/reducer";
import { shortPath, stepStopped, stepWords, toolName, workSummary } from "./stepWords";

const step = (extra: Partial<ChatTool> = {}): ChatTool => ({ kind: "tool", id: "s1", type: "dynamic_tool", title: null, status: "completed", run: 1, at: 1, ...extra });
const command = (extra: Partial<ChatTool> = {}) => step({ type: "command_execution", input: "pnpm test", ...extra });
const change = (extra: Partial<ChatTool> = {}) => step({ type: "file_change", fileName: "C:/Projects/example-project/src/auth/login.ts", ...extra });

describe("what a step's line says", () => {
  it("says Running while a command is under way and Ran once it is over", () => {
    for (const status of ["running", "waiting", "pending"]) expect(stepWords(command({ status }))).toEqual({ kind: "run", verb: "Running", target: "pnpm test", code: true });
    expect(stepWords(command())).toEqual({ kind: "run", verb: "Ran", target: "pnpm test", code: true });
  });

  it("names a changed file by its last folders", () => {
    expect(stepWords(change())).toEqual({ kind: "edit", verb: "Edited", target: "src/auth/login.ts", code: true });
    expect(stepWords(change({ status: "running", fileName: "C:\\Projects\\example-project\\src\\auth\\login.ts" }))).toEqual({ kind: "edit", verb: "Editing", target: "src/auth/login.ts", code: true });
  });

  it("words the Read, Grep and WebFetch tools by what they do", () => {
    expect(stepWords(step({ toolName: "Read", fileName: "C:/Projects/example-project/src/app.ts" }))).toEqual({ kind: "read", verb: "Read", target: "example-project/src/app.ts", code: true });
    expect(stepWords(step({ toolName: "Grep", input: "TODO", status: "running" }))).toEqual({ kind: "search", verb: "Searching", target: "TODO", code: true });
    expect(stepWords(step({ toolName: "WebFetch", input: "https://example.com/docs" }))).toEqual({ kind: "web", verb: "Opened", target: "https://example.com/docs", code: true });
  });

  it("names a tool server's tool in words, without the server's prefix", () => {
    expect(stepWords(step({ toolName: "mcp__board__move_board_card" }))).toEqual({ kind: "tool", verb: null, target: "Move board card", code: false });
  });

  it("puts no verb before one of the engine's own steps, whose title is its input", () => {
    expect(stepWords(command({ title: "Preparing workspace", input: "Preparing workspace" }))).toEqual({ kind: "run", verb: null, target: "Preparing workspace", code: false });
  });

  it("shows the first line of a command of several lines", () => {
    expect(stepWords(command({ input: "cd example-project\r\npnpm test" })).target).toBe("cd example-project");
  });
});

describe("a path in the chat's folder", () => {
  it("is shown from that folder, whatever the slashes and the case of its drive", () => {
    expect(shortPath("D:\\Projects\\example-project\\tests\\auth.test.ts", "d:/Projects/example-project")).toBe("tests/auth.test.ts");
    expect(shortPath("D:/Projects/example-project-2/src/a/b.ts", "D:/Projects/example-project")).toBe("src/a/b.ts");
  });
});

describe("the folded steps in one line", () => {
  it("counts them with what changed the project first, and says one or many", () => {
    const steps = [
      step({ toolName: "mcp__board__move_board_card" }),
      step({ toolName: "WebFetch" }),
      step({ toolName: "Grep" }),
      step({ toolName: "Read" }),
      step({ toolName: "Read" }),
      command(),
      command(),
      command(),
      change(),
    ];
    expect(workSummary(steps, 0)).toBe("Edited 1 file, ran 3 commands, read 2 files, searched once, opened 1 page, used 1 tool");
  });

  it("counts the files changed, when known, rather than the edits", () => {
    expect(workSummary([change(), change(), change()], 2)).toBe("Edited 2 files");
    expect(workSummary([change(), change()], 0)).toBe("Edited 2 files");
  });

  it("falls back to a plain label when there is nothing to count", () => {
    expect(workSummary([], 0)).toBe("Steps");
  });
});

describe("the small words", () => {
  it("shortens a path to its last two folders and its file, with forward slashes", () => {
    expect(shortPath("C:\\Projects\\example-project\\src\\auth\\login.ts")).toBe("src/auth/login.ts");
    expect(shortPath("/home/quill/example-project/README.md")).toBe("quill/example-project/README.md");
    expect(shortPath("login.ts")).toBe("login.ts");
    expect(shortPath("/")).toBe("/");
  });

  it("puts a tool's name in words, from snake case or camel case", () => {
    expect(toolName("mcp__board__move_board_card")).toBe("Move board card");
    expect(toolName("moveBoardCard")).toBe("Move board card");
  });

  it("counts a step as stopped when it was interrupted or cancelled, and no other", () => {
    expect(stepStopped({ status: "interrupted" })).toBe(true);
    expect(stepStopped({ status: "cancelled" })).toBe(true);
    for (const status of ["completed", "failed", "running"]) expect(stepStopped({ status })).toBe(false);
  });
});

it("shows the path a file was read from, never the call's raw arguments", () => {
  const read = applyItem(emptyChat, { kind: "event", sequence: 1, event: { type: "turn-item.updated", payload: { id: "i1", type: "dynamic_tool", toolName: "Read", status: "completed", ordinal: 1, input: { file_path: "C:/Projects/example-project/src/login.ts", limit: 20 } } } }).entries[0] as ChatTool;
  expect(stepWords(read, "C:/Projects/example-project")).toMatchObject({ kind: "read", target: "src/login.ts", code: true });
});
