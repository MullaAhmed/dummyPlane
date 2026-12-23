// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { TerminalPayload } from "@/nodes/types";
import { toast } from "sonner";
import { createNodesStore, nodesStore, rebaseTerminalFolders, sessionOf, terminalOf, updateSession } from "./nodes";
import { errorToasts } from "@/lib/errorToast.testkit";

vi.mock("sonner", () => ({ toast: { error: vi.fn(), dismiss: vi.fn() } }));

const payload: TerminalPayload = { title: "A", name: "", cwd: "C:/code", agent: "shell", command: "", shell: "default" };
let saves: { id: string; kind: string; payloadJson: string }[];

beforeEach(() => {
  saves = [];
  mockIPC((cmd, args) => {
    if (cmd === "save_node") saves.push(args as { id: string; kind: string; payloadJson: string });
  });
});
afterEach(() => {
  clearMocks();
  vi.useRealTimers();
});

it("saves a created node immediately", async () => {
  const { store } = createNodesStore();
  await store.getState().create("n1", { workspaceId: "w1", kind: "terminal", payload });
  expect(saves.map((s) => s.id)).toEqual(["n1"]);
  expect(JSON.parse(saves[0].payloadJson)).toEqual(payload);
});

it("groups quick updates into one save after 500 ms", async () => {
  const { store } = createNodesStore();
  await store.getState().create("n1", { workspaceId: "w1", kind: "terminal", payload });
  vi.useFakeTimers();
  store.getState().update("n1", { title: "B" });
  store.getState().update("n1", { title: "C" });
  expect(saves).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(500);
  expect(saves).toHaveLength(2);
  expect(JSON.parse(saves[1].payloadJson).title).toBe("C");
});

it("flushes pending updates on demand", async () => {
  const { store, flushPending } = createNodesStore();
  await store.getState().create("n1", { workspaceId: "w1", kind: "terminal", payload });
  store.getState().update("n1", { title: "Z" });
  await flushPending();
  expect(JSON.parse(saves[saves.length - 1].payloadJson).title).toBe("Z");
});

it("hydrates from SQLite without overwriting newer in-memory nodes", async () => {
  const { store } = createNodesStore();
  await store.getState().create("n1", { workspaceId: "w1", kind: "terminal", payload: { ...payload, title: "fresh" } });
  store.getState().hydrate("w1", [
    { id: "n1", kind: "terminal", payloadJson: JSON.stringify({ ...payload, title: "stale" }) },
    { id: "n2", kind: "terminal", payloadJson: JSON.stringify(payload) },
    { id: "bad", kind: "terminal", payloadJson: "{not json" },
  ]);
  const { nodes } = store.getState();
  expect(terminalOf(nodes.n1)?.title).toBe("fresh");
  expect(nodes.n2.workspaceId).toBe("w1");
  expect(nodes.bad).toBeUndefined();
});

it("forgets the nodes of a workspace", async () => {
  const { store } = createNodesStore();
  await store.getState().create("a", { workspaceId: "w1", kind: "terminal", payload });
  await store.getState().create("b", { workspaceId: "w2", kind: "terminal", payload });
  expect(store.getState().forgetWorkspace("w1")).toEqual(["a"]);
  expect(Object.keys(store.getState().nodes)).toEqual(["b"]);
});

it("reads payloads saved with a preset instead of an agent", () => {
  const store = createNodesStore().store;
  store.getState().hydrate("w1", [
    { id: "old", kind: "terminal", payloadJson: JSON.stringify({ title: "T", cwd: "C:/", preset: "codex", command: "", shell: "cmd" }) },
    { id: "bad", kind: "terminal", payloadJson: "{" },
  ]);
  expect(terminalOf(store.getState().nodes.old)?.agent).toBe("codex");
  expect(store.getState().nodes.bad).toBeUndefined();
});

it("reads a node saved as an orchestrator as a fleet, and keeps it apart from terminals", () => {
  const { store } = createNodesStore();
  store.getState().hydrate("w1", [
    { id: "o1", kind: "orchestrator", payloadJson: '{"name":"Chef"}' },
    { id: "t1", kind: "terminal", payloadJson: JSON.stringify(payload) },
  ]);
  expect(store.getState().nodes.o1).toEqual({ workspaceId: "w1", kind: "fleet", payload: { name: "Chef" } });
  expect(terminalOf(store.getState().nodes.t1)).toEqual(payload);
  expect(terminalOf(store.getState().nodes.o1)).toBeUndefined();
  expect(terminalOf(undefined)).toBeUndefined();
});

it("saves a fleet under the kind it always had in the database, and the other kinds under their own", async () => {
  const { store } = createNodesStore();
  await store.getState().create("o1", { workspaceId: "w1", kind: "fleet", payload: { name: "Chef" } });
  await store.getState().create("t1", { workspaceId: "w1", kind: "terminal", payload });
  expect(saves.map((s) => [s.id, s.kind])).toEqual([["o1", "orchestrator"], ["t1", "terminal"]]);
});

it("reads what a fleet saved as an orchestrator holds, and writes it back as an orchestrator", async () => {
  const { store } = createNodesStore();
  const session = { ...payload, agent: "claude", role: "orchestrator" };
  store.getState().hydrate("w1", [{ id: "o1", kind: "orchestrator", payloadJson: JSON.stringify({ name: "Orchestrator", session }) }]);
  expect(store.getState().nodes.o1).toMatchObject({ kind: "fleet", payload: { name: "Fleet", session: { role: "orchestrator" } } });
  await store.getState().persist("o1");
  expect(saves.map((s) => s.kind)).toEqual(["orchestrator"]);
  expect(JSON.parse(saves[0].payloadJson).session.role).toBe("orchestrator");
});

it("does not read a row whose kind is the in-memory name: that was never saved", () => {
  const { store } = createNodesStore();
  store.getState().hydrate("w1", [{ id: "x", kind: "fleet" as never, payloadJson: '{"name":"Chef"}' }]);
  expect(store.getState().nodes.x).toBeUndefined();
});

it("finds a node's Claude session, a terminal's own or a fleet's, and changes it where it lives", async () => {
  const session: TerminalPayload = { title: "Chef", name: "Chef", agent: "claude", cwd: "C:/code", shell: "default", command: "", sessionId: "s1", role: "orchestrator" };
  await nodesStore.getState().create("t1", { workspaceId: "w1", kind: "terminal", payload: { ...payload, agent: "claude", sessionId: "s0" } });
  await nodesStore.getState().create("o1", { workspaceId: "w1", kind: "fleet", payload: { name: "Chef", session } });
  await nodesStore.getState().create("o2", { workspaceId: "w1", kind: "fleet", payload: { name: "Ancien" } });
  expect(sessionOf(nodesStore.getState().nodes.o1)).toEqual(session);
  expect(sessionOf(nodesStore.getState().nodes.o2)).toBeUndefined();
  updateSession("o1", { sessionId: "s2" });
  updateSession("t1", { sessionId: "s3" });
  updateSession("o2", { sessionId: "s4" });
  expect(nodesStore.getState().nodes.o1.payload).toEqual({ name: "Chef", session: { ...session, sessionId: "s2" } });
  expect(sessionOf(nodesStore.getState().nodes.t1)?.sessionId).toBe("s3");
  expect(nodesStore.getState().nodes.o2.payload).toEqual({ name: "Ancien" });
});

it("moves a fleet's session and mission paths with the project's folder (backlog H2)", async () => {
  await nodesStore.getState().create("chef", {
    workspaceId: "w1",
    kind: "fleet",
    payload: {
      name: "Chef",
      session: { ...payload, cwd: "C:/code/api", agent: "claude" },
      mission: { state: "plan", maxAgents: 4, project: "C:/code/api", members: [] },
    },
  });
  rebaseTerminalFolders("C:/code/api", "D:/api");
  const record = nodesStore.getState().nodes.chef;
  expect(record.kind === "fleet" && record.payload.session?.cwd).toBe("D:/api");
  expect(record.kind === "fleet" && record.payload.mission?.project).toBe("D:/api");
});

it("tells the user when a deferred save is refused", async () => {
  const { store } = createNodesStore();
  await store.getState().create("n1", { workspaceId: "w1", kind: "terminal", payload });
  mockIPC((cmd) => {
    if (cmd === "save_node") throw new Error("disk full");
  });
  vi.useFakeTimers();
  store.getState().update("n1", { title: "B" });
  await vi.advanceTimersByTimeAsync(500);
  expect(errorToasts(vi.mocked(toast.error))).toEqual([{ title: "Could not save your last change", description: "It is tried again by itself" }]);
});

it("saves an agent's output under its own kind, and reads it back after a reload", async () => {
  const { store } = createNodesStore();
  const output = { title: "Tests", source: "t1", ui: 'root = Stack([Text("ok")])', updatedAt: 5 };
  await store.getState().create("o1", { workspaceId: "w1", kind: "output", payload: output });
  expect(saves[saves.length - 1]).toMatchObject({ id: "o1", kind: "output" });
  const reloaded = createNodesStore().store;
  reloaded.getState().hydrate("w1", [
    { id: "o1", kind: "output", payloadJson: saves[saves.length - 1].payloadJson },
    { id: "o2", kind: "output", payloadJson: '{"title":"no content"}' },
  ]);
  expect(reloaded.getState().nodes.o1).toEqual({ workspaceId: "w1", kind: "output", payload: output });
  // Without its content an output cannot be shown: it is skipped like any unreadable node.
  expect(reloaded.getState().nodes.o2).toBeUndefined();
});

it("tells its subscribers when a node is closed and when Undo brings it back", async () => {
  const { store } = createNodesStore();
  await store.getState().create("n1", { workspaceId: "w1", kind: "terminal", payload });
  const told = vi.fn();
  store.subscribe(told);
  store.getState().close("n1");
  expect(told).toHaveBeenCalledTimes(1);
  expect(store.getState().isClosed("n1")).toBe(true);
  await store.getState().persist("n1");
  expect(told).toHaveBeenCalledTimes(2);
  expect(store.getState().isClosed("n1")).toBe(false);
  // Saving a node that was never closed changes nothing a subscriber reads.
  await store.getState().persist("n1");
  expect(told).toHaveBeenCalledTimes(2);
});
