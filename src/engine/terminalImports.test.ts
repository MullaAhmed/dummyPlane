// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { sessionOfImport, terminalOfImport } from "./terminalImports";

const base: TerminalPayload = { title: "A", name: "A", cwd: "C:/code/example-project", agent: "claude", command: "", shell: "default" };

beforeEach(() => mockIPC(() => undefined));
afterEach(() => clearMocks());

it("reads the session an imported thread names", () => {
  expect(sessionOfImport("import:claudeAgent:0b9f-1")).toBe("0b9f-1");
  expect(sessionOfImport("import:claudeAgent:")).toBeUndefined();
  expect(sessionOfImport("thread-1")).toBeUndefined();
});

it("makes a thread read only while a terminal writes its session, never a chat's own", async () => {
  await nodesStore.getState().create("term", { workspaceId: "w1", kind: "terminal", payload: { ...base, sessionId: "s-term" } });
  await nodesStore.getState().create("chat", {
    workspaceId: "w1",
    kind: "terminal",
    payload: { ...base, sessionId: "s-chat", engine: { threadId: "t-chat" } as TerminalPayload["engine"] },
  });
  expect(terminalOfImport("import:claudeAgent:s-term")).toBe("term");
  expect(terminalOfImport("import:codex:s-term")).toBe("term");
  expect(terminalOfImport("import:claudeAgent:s-chat")).toBeUndefined();
  expect(terminalOfImport("import:claudeAgent:s-none")).toBeUndefined();
  expect(terminalOfImport("s-term")).toBeUndefined();
});
