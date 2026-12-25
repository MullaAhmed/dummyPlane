// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { toast } from "sonner";
import { loadScene } from "@/canvas/sceneCache";
import { confirmAction } from "@/components/confirm";
import { NEW_MISSION } from "@/mission/mission";
import { isFleetClosed } from "@/mission/store";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspacesStore } from "@/store/workspaces";
import { closeCanvas, closeTab, deleteCanvas, deleteClosed, reopenCanvas, reopenLast } from "./workspaceActions";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/components/confirm", () => ({ confirmAction: vi.fn(() => Promise.resolve(false)) }));

/** The rows as Rust keeps them: closing a canvas touches none of them. */
interface Row {
  id: string;
  name: string;
  closedAt: number | null;
  elementsJson: string;
  nodes: { id: string; kind: string; payloadJson: string }[];
}
let rows: Row[];
let calls: { cmd: string; args: Record<string, unknown> }[];
let failing: string | null;

const terminal = (name: string, extra: object = {}) => ({ title: name, name, agent: "claude", cwd: "C:/code", shell: "default", command: "", sessionId: `s-${name}`, ...extra });
const node = (id: string, kind: string, payload: object) => ({ id, kind, payloadJson: JSON.stringify(payload) });
const element = (id: string) => ({ id, type: "rectangle", x: 0, y: 0, width: 10, height: 10, version: 1, isDeleted: false });
const named = (cmd: string) => calls.filter((call) => call.cmd === cmd);
const open = () => workspacesStore.getState().workspaces.map((w) => w.id);
const tab = (id: string) => workspacesStore.getState().workspaces.find((w) => w.id === id)!;

beforeEach(async () => {
  vi.mocked(confirmAction).mockReset().mockResolvedValue(false);
  calls = [];
  failing = null;
  rows = [
    {
      id: "w1",
      name: "Sign-in",
      closedAt: null,
      elementsJson: JSON.stringify([element("drawn")]),
      nodes: [node("batman", "terminal", terminal("Batman")), node("robin", "terminal", terminal("Robin")), node("board", "kanban", { title: "Sign-in", columns: [], cards: {} }), node("sticky", "note", { text: "kept" })],
    },
    { id: "w2", name: "Release", closedAt: null, elementsJson: "[]", nodes: [] },
  ];
  mockIPC((cmd, raw) => {
    const args = (raw ?? {}) as Record<string, unknown>;
    calls.push({ cmd, args });
    if (cmd === failing) throw { kind: "db", message: "database is locked" };
    const row = rows.find((r) => r.id === args.id);
    const workspace = (r: Row) => ({ id: r.id, projectId: "p1", name: r.name, position: 0, pantheon: "dc", kind: "canvas", folder: null });
    if (cmd === "list_workspaces") return rows.filter((r) => r.closedAt === null).map(workspace);
    if (cmd === "list_closed_workspaces") return rows.filter((r) => r.closedAt !== null).map(({ id, name, closedAt, nodes }) => ({ id, name, closedAt, nodes }));
    if (cmd === "close_workspace") row!.closedAt = 5;
    if (cmd === "reopen_workspace") return ((row!.closedAt = null), workspace(row!));
    if (cmd === "delete_workspace") rows = rows.filter((r) => r !== row);
    if (cmd === "load_workspace") return { elementsJson: row!.elementsJson, appStateJson: null, files: [], nodes: row!.nodes };
    if (cmd === "save_node") {
      const at = rows.find((r) => r.id === args.workspaceId)!;
      at.nodes = [...at.nodes.filter((n) => n.id !== args.id), { id: args.id as string, kind: args.kind as string, payloadJson: args.payloadJson as string }];
    }
    return null;
  });
  await workspacesStore.getState().load("p1");
  await loadScene("w1");
});

afterEach(async () => {
  failing = null;
  const { forgetWorkspaces } = await import("@/app/forget");
  forgetWorkspaces(["w1", "w2"]);
  agentActivityStore.setState({ activities: {} });
  vi.restoreAllMocks();
  clearMocks();
});

it("closes at once when nothing would stop, deletes no row, and opens as it was", async () => {
  const before = JSON.stringify(rows[0].nodes);
  await expect(closeCanvas(tab("w1"))).resolves.toBe(true);
  expect(confirmAction).not.toHaveBeenCalled();
  expect(open()).toEqual(["w2"]);
  expect(nodesStore.getState().nodes).toEqual({});
  expect(named("delete_workspace")).toEqual([]);
  // A save with no node in it would purge the rows.
  expect(named("save_scene")).toEqual([]);
  expect(JSON.stringify(rows[0].nodes)).toBe(before);
  await reopenLast();
  expect(open()).toEqual(["w2", "w1"]);
  const scene = await loadScene("w1");
  expect(scene.initialData.elements?.map((e) => e.id)).toEqual(["drawn"]);
  expect(Object.keys(nodesStore.getState().nodes).sort()).toEqual(["batman", "board", "robin", "sticky"]);
  // Stopped, as after a restart: nothing was started.
  expect(named("pty_spawn")).toEqual([]);
  expect(terminalStatusStore.getState().statuses).toEqual({});
});

it("asks first when an agent is at work, naming it alone, and stays open on Cancel", async () => {
  terminalStatusStore.getState().set("batman", { state: "running" });
  agentActivityStore.setState({ activities: { batman: { activity: "working", since: 1 } } } as never);
  await expect(closeCanvas(tab("w1"))).resolves.toBe(false);
  const asked = vi.mocked(confirmAction).mock.calls[0][0];
  expect(asked.title).toBe("Close “Sign-in”?");
  expect(asked.description).toMatch(/^Batman is working and stops\.\n\nNothing is deleted/);
  // Nothing is deleted: the plain button, not the red one.
  expect(asked.destructive).toBeUndefined();
  expect(open()).toEqual(["w1", "w2"]);
  expect(named("close_workspace")).toEqual([]);
  vi.mocked(confirmAction).mockResolvedValue(true);
  await expect(closeCanvas(tab("w1"))).resolves.toBe(true);
  expect(named("pty_kill").map((call) => call.args.nodeId)).toContain("batman");
});

it("writes what was changed a moment before it closes", async () => {
  nodesStore.getState().update("sticky", { text: "changed just now" });
  await closeCanvas(tab("w1"));
  expect(rows[0].nodes.find((n) => n.id === "sticky")?.payloadJson).toContain("changed just now");
});

it("stays open, and says so, when something of it could not be saved", async () => {
  const error = vi.spyOn(toast, "error").mockImplementation(() => "");
  failing = "save_node";
  nodesStore.getState().update("sticky", { text: "not on the disk" });
  await expect(closeCanvas(tab("w1"))).resolves.toBe(false);
  expect(named("close_workspace")).toEqual([]);
  expect(nodesStore.getState().nodes.sticky.payload).toMatchObject({ text: "not on the disk" });
  expect(error.mock.calls.some(([title]) => title === "The canvas stays open")).toBe(true);
});

it("holds a mission before its first agent stops, and still once its canvas is open again", async () => {
  rows[0].nodes.push(node("chef", "orchestrator", { name: "Chef", mission: { ...NEW_MISSION, state: "en_cours", name: "Auth" } }));
  nodesStore.getState().hydrate("w1", rows[0].nodes as never);
  vi.mocked(confirmAction).mockResolvedValue(true);
  terminalStatusStore.getState().set("batman", { state: "running" });
  let held: boolean | undefined;
  const stop = terminalStatusStore.subscribe(({ statuses }) => {
    if (!statuses.batman) held ??= isFleetClosed("chef");
  });
  await closeCanvas(tab("w1"));
  stop();
  expect(vi.mocked(confirmAction).mock.calls[0][0].description).toContain("The mission “Auth” pauses");
  expect(held).toBe(true);
  await reopenCanvas("w1");
  await loadScene("w1");
  expect(isFleetClosed("chef")).toBe(true);
});

it("lets the mission go on when the canvas could not be closed", async () => {
  rows[0].nodes.push(node("chief", "orchestrator", { name: "Chief", mission: { ...NEW_MISSION, state: "en_cours" } }));
  nodesStore.getState().hydrate("w1", rows[0].nodes as never);
  vi.mocked(confirmAction).mockResolvedValue(true);
  failing = "close_workspace";
  await expect(closeCanvas(tab("w1"))).rejects.toThrow();
  expect(isFleetClosed("chief")).toBe(false);
  expect(open()).toEqual(["w1", "w2"]);
});

it("offers an Undo that puts the tab back in its place", async () => {
  const told = vi.spyOn(toast, "success").mockImplementation(() => "");
  await closeCanvas(tab("w1"));
  const [title, options] = told.mock.calls[0] as unknown as [string, { action: { onClick: () => void } }];
  expect(title).toBe("“Sign-in” is closed");
  const gone = vi.spyOn(toast, "dismiss");
  options.action.onClick();
  await vi.waitFor(() => expect(open()).toEqual(["w1", "w2"]));
  expect(workspacesStore.getState().activeId).toBe("w1");
  // Open again, nothing is left to undo.
  await vi.waitFor(() => expect(gone).toHaveBeenCalledWith("canvas-closed:w1"));
});

it("closes once for two presses, and never the last open canvas", async () => {
  await Promise.all([closeCanvas(tab("w1")), closeCanvas(tab("w1"))]);
  expect(named("close_workspace")).toHaveLength(1);
  await expect(closeCanvas(tab("w2"))).resolves.toBe(false);
  expect(open()).toEqual(["w2"]);
});

it("deletes for good after a question that says what is lost, an open canvas or a closed one", async () => {
  await deleteCanvas(tab("w1"));
  const asked = vi.mocked(confirmAction).mock.calls[0][0];
  expect(asked.title).toBe("Delete “Sign-in” for good?");
  expect(asked.description).toContain("the board “Sign-in”, 1 note, the drawings");
  expect(asked.description).toContain("the 2 chats");
  expect(asked.destructive).toBe(true);
  expect(named("delete_workspace")).toEqual([]);
  await closeCanvas(tab("w1"));
  vi.mocked(confirmAction).mockResolvedValue(true);
  await expect(deleteClosed(workspacesStore.getState().closed[0])).resolves.toBe(true);
  expect(named("delete_workspace").map((call) => call.args.id)).toEqual(["w1"]);
  expect(workspacesStore.getState().closed).toEqual([]);
});

it("closes the code and notes tabs without asking: their files stay on disk, nothing is erased", async () => {
  const remove = vi.spyOn(workspacesStore.getState(), "remove").mockResolvedValue();
  for (const kind of ["code", "notes"] as const) await closeTab({ ...tab("w1"), id: kind, kind });
  expect(confirmAction).not.toHaveBeenCalled();
  expect(remove.mock.calls).toEqual([["code"], ["notes"]]);
});
