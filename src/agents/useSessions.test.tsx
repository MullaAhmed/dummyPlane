// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { canvasStore } from "@/canvas/canvasStore";
import { loadScene } from "@/canvas/sceneCache";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { agentActivityStore } from "@/store/agentActivity";
import { workspacesStore, type Workspace } from "@/store/workspaces";
import { canvasAgentsStore } from "./canvasAgents";
import { forgetStarted, OTHERS_AFTER_MS, OTHERS_AT_LATEST_MS, useSessions } from "./useSessions";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/canvas/sceneCache", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/canvas/sceneCache")>()), loadScene: vi.fn(() => Promise.resolve()) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const canvas = (id: string) => ({ id, projectId: "p1", name: id, kind: "canvas" }) as unknown as Workspace;
/** The rows the database holds of the agents on a canvas not read: one that reported blocked, one at rest, a chat. */
const row = (id: string, more: object = {}) => ({ id, workspaceId: "w2", kind: "terminal", payloadJson: JSON.stringify({ title: id, name: id, agent: "claude", cwd: "C:/code", shell: "default", command: "", ...more }) });
const asked: unknown[] = [];
const rows = [row("blocked", { lastReport: { status: "blocked", summary: "A login.", at: 1 } }), row("rests"), row("chat", { engine: { threadId: "th", model: "claude-opus-5-6", launched: true } })];
const drawn = () => canvasStore.setState({ api: {} as never });

beforeEach(() => {
  vi.useFakeTimers();
  // An idle moment comes at once.
  vi.stubGlobal("requestIdleCallback", (run: () => void) => setTimeout(run, 0));
  vi.stubGlobal("cancelIdleCallback", (id: number) => clearTimeout(id));
  forgetStarted();
  vi.mocked(loadScene).mockClear();
  asked.length = 0;
  canvasAgentsStore.setState({ byProject: {} });
  nodesStore.setState({ nodes: {} });
  terminalStatusStore.setState({ statuses: {} });
  agentActivityStore.setState({ activities: {} });
  mockIPC((cmd, args) => (cmd === "agent_nodes" ? (asked.push((args as { projectId: string }).projectId), rows) : undefined));
  canvasStore.setState({ api: null });
  workspacesStore.setState({ workspaces: [canvas("w1"), canvas("w2")], activeId: "w1", lastCanvasId: "w1" });
});
afterEach(() => {
  vi.useRealTimers();
  clearMocks();
  vi.unstubAllGlobals();
  canvasStore.setState({ api: null });
  workspacesStore.setState({ workspaces: [], activeId: null, lastCanvasId: null });
});

function Reads({ atRest }: { atRest: boolean }) {
  useSessions("all", "", { atRest });
  return null;
}
async function mount(atRest: boolean) {
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Reads atRest={atRest} />));
  return () => act(async () => root.unmount());
}
const pass = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));

let need = 0;
function Counts() {
  need = useSessions("all", "", { atRest: true }).counts.waiting;
  return null;
}

it("reads the agents of the other canvases for the title bar's figure, only once the first one has stood a while, and no scene", async () => {
  const unmount = await mount(true);
  await pass(OTHERS_AFTER_MS + 100);
  expect(asked).toEqual([]);
  await act(async () => drawn());
  await pass(OTHERS_AFTER_MS - 100);
  expect(asked).toEqual([]);
  await pass(200);
  expect(asked).toEqual(["p1"]);
  expect(loadScene).not.toHaveBeenCalled();
  // Kept apart: a node the app holds is one whose canvas it has read.
  expect(nodesStore.getState().nodes).toEqual({});
  await unmount();
});

it("reads them too where the app opened on no canvas", async () => {
  const unmount = await mount(true);
  await pass(OTHERS_AT_LATEST_MS + 100);
  expect(asked).toEqual(["p1"]);
  await unmount();
});

it("counts from those rows what the panel's Needs you counts once the canvas is read", async () => {
  drawn();
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Counts />));
  await pass(OTHERS_AFTER_MS + 100);
  await act(async () => {
    for (const id of ["chat", "blocked"]) terminalStatusStore.getState().set(id, { state: "running" });
    agentActivityStore.getState().apply({ nodeId: "chat", activity: "waiting", since: 1 });
  });
  expect(need).toBe(2);
  // The canvas is read (the panel was opened): the same figure from the nodes, and one gone meanwhile is not counted from its old row.
  await act(async () => nodesStore.getState().hydrate("w2", rows as never));
  expect(need).toBe(2);
  await act(async () => root.unmount());
});

it("reads them at once for the panel, which was opened to see them", async () => {
  const unmount = await mount(false);
  expect(vi.mocked(loadScene).mock.calls).toEqual([["w2"]]);
  await unmount();
});
