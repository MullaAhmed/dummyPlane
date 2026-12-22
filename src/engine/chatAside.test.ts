// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { asideNodeOf, refusedAside } from "./chatAside";

const base: TerminalPayload = { title: "A", name: "A", cwd: "C:/code/example-project", agent: "claude", command: "", shell: "default" };

beforeEach(() => mockIPC(() => undefined));
afterEach(() => clearMocks());

it("finds the chat a node set aside in terminal view", async () => {
  await nodesStore.getState().create("aside", { workspaceId: "w1", kind: "terminal", payload: { ...base, chatAside: { threadId: "t-aside", model: "claude-sonnet-5-5" } } });
  expect(asideNodeOf("t-aside")).toBe("aside");
  expect(asideNodeOf("t-other")).toBeUndefined();
});

it("keeps a chat in terminal view read only in the client", async () => {
  await nodesStore.getState().create("aside2", { workspaceId: "w1", kind: "terminal", payload: { ...base, chatAside: { threadId: "t-2", model: "claude-sonnet-5-5" } } });
  for (const about of ["send", "mode", "model", "unarchive", "launch", "rewind", "delete", "rename", "aside"]) expect(refusedAside(about, "t-2"), about).toBe(true);
  // Reading it stays open, and another chat is not held.
  expect(refusedAside("imported", "t-2")).toBe(false);
  expect(refusedAside("send", "t-other")).toBe(false);
});
