import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { installChatNames } from "./chatNames";

const calls = vi.hoisted(() => ({ change: vi.fn(), view: vi.fn() }));
vi.mock("@/engine/manage/live", () => ({ chatChanges: { change: calls.change, view: calls.view } }));
vi.mock("@excalidraw/excalidraw", () => ({}));

const chat = (name: string, threadId: string): TerminalPayload => ({ title: "Claude · api", name, agent: "claude", cwd: "C:/api", shell: "default", command: "", engine: { threadId, model: "m" } });

let stop: () => void;
beforeEach(() => {
  vi.clearAllMocks();
  calls.change.mockResolvedValue({ done: [], refused: [], undo: null });
  calls.view.mockReturnValue({ t1: { id: "t1", title: "Claude · api" }, t2: { id: "t2", title: "Batgirl" } });
  nodesStore.setState({
    nodes: {
      n1: { workspaceId: "w", kind: "terminal", payload: chat("Superman", "t1") },
      n2: { workspaceId: "w", kind: "terminal", payload: chat("Robin", "t2") },
      n3: { workspaceId: "w", kind: "terminal", payload: chat("Storm", "unlaunched") },
    },
  });
  stop = installChatNames();
});
afterEach(() => stop());

const rename = (id: string, name: string) =>
  nodesStore.setState(({ nodes }) => ({ nodes: { ...nodes, [id]: { ...nodes[id], payload: { ...(nodes[id].payload as TerminalPayload), name } } as never } }));

it("leaves the names it found as they are, and renames a chat's thread when its card is renamed", () => {
  expect(calls.change).not.toHaveBeenCalled();
  rename("n1", "Wonder Woman");
  expect(calls.change).toHaveBeenCalledExactlyOnceWith(["t1"], { type: "rename", title: "Wonder Woman" });
});

it("sends nothing for a thread already so named, nor for one the engine does not have yet, nor for an empty name", () => {
  rename("n2", "Batgirl");
  rename("n3", "Rogue");
  rename("n1", "  ");
  expect(calls.change).not.toHaveBeenCalled();
});

it("stops", () => {
  stop();
  rename("n1", "Wonder Woman");
  expect(calls.change).not.toHaveBeenCalled();
  stop = () => undefined;
});
