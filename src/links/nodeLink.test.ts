// @vitest-environment happy-dom
import { mockIPC } from "@tauri-apps/api/mocks";
import { beforeAll, expect, it, vi } from "vitest";
import { parseNodeLink } from "@/mcp/nodeTools";
import { nodesStore } from "@/store/nodes";
import { t3ThreadLink } from "./t3Link";

vi.mock("@excalidraw/excalidraw", () => ({}));

const ENV = "42918a75-1b2c-4d3e-8f90-0123456789ab";
const THREAD = "a146d979-0b1c-4d2e-9f30-abcdefabcdef";

beforeAll(async () => {
  mockIPC(() => undefined);
  await nodesStore.getState().create("ada", { workspaceId: "w1", kind: "terminal", payload: { title: "", name: "Ada", agent: "claude", cwd: "C:/code", shell: "default", command: "", engine: { threadId: THREAD, model: "m" } } });
});

it("reads a chat's copied upstream link as its card, for read_node and link_agent", () => {
  expect(parseNodeLink(t3ThreadLink({ environmentId: ENV, threadId: THREAD }))).toEqual({ kind: "terminal", id: "ada" });
  // A thread no card shows names no node, and no name is guessed from it.
  expect(parseNodeLink(t3ThreadLink({ environmentId: ENV, threadId: "b146d979-0b1c-4d2e-9f30-abcdefabcdef" }))).toEqual({ kind: "terminal", id: "" });
  // The node links stay as they were.
  expect(parseNodeLink("dummyplane://terminal/ada")).toEqual({ kind: "terminal", id: "ada" });
  expect(parseNodeLink("ada")).toEqual({ kind: null, id: "ada" });
});
