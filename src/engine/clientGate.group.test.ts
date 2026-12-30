// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { canvasAgentsStore } from "@/agents/canvasAgents";
import { cachedElements, forgetScene } from "@/canvas/sceneCache";
import { joiningStore, noteGroupStart } from "@/chat/groupStarts";
import { nodesStore } from "@/store/nodes";
import { projectsStore, type Project } from "@/store/projects";
import { workspacesStore } from "@/store/workspaces";
import { keepWorktreeWords, worktreeWords } from "@/chat/client/worktreeWords";
import { forgetReadProjects } from "./cardsAnywhere";
import { emptyShell } from "./shell";
import { shellStore } from "./roster";

/*
 * "New chat in group" of the Chat view's list: the card goes into that group's frame, on the canvas that holds it, whichever
 * is on screen, and its thread joins the group as soon as the engine has it. Project "a" is open on canvas "a1".
 */
const world = vi.hoisted(() => ({ placed: [] as { workspaceId: string; groupId: unknown; title?: string }[], asked: [] as [string, unknown][], places: true, refuses: null as string | null }));
vi.mock("@excalidraw/excalidraw", () => ({}));
// Git's own list of the project's worktrees, in the folders dummyPlane makes them in.
const git = vi.hoisted(() => ({ names: vi.fn(async (_: string) => [{ name: "fix", path: "D:\\agents\\api\\fix", branch: "me/fix" }]) }));
vi.mock("@/worktrees/ipc", () => ({ worktreeNames: git.names }));
vi.mock("./sessions", () => ({ connected: async () => ({ call: async () => ({}) }) }));
vi.mock("./threadCommand", () => ({
  threadCommand: async (threadId: string, command: { type: string; group?: unknown }) => {
    world.asked.push([threadId, command.group]);
    if (world.refuses) throw new Error(world.refuses);
  },
}));
vi.mock("./placeChat", () => ({
  placeChatOf: async (workspaceId: string, _: unknown, given: { cwd: string; title?: string; groupId?: string | null; starts: { threadId: string } }) => {
    world.placed.push({ workspaceId, groupId: given.groupId, title: given.title });
    if (!world.places) return null;
    await nodesStore.getState().create("new", { workspaceId, kind: "terminal", payload: { title: "", name: "Robin", agent: "claude", cwd: given.cwd, shell: "default", command: "", engine: { threadId: given.starts.threadId, model: "m", launched: true } } });
    return "new";
  },
}));
vi.mock("./engine", async (original) => ({ ...(await original<typeof import("./engine")>()), chatKit: async (_: unknown, id: string) => `kit-of-${id}` }));

const { judge } = await import("./clientGate");

const launch = (threadId = "t-new", more: object = {}) =>
  judge({ id: 1, tag: "orchestration.launchThread", command: null, threadId, about: "launch", paired: false, payload: { threadId, projectId: "api", modelSelection: { model: "claude-opus-5-5" }, runtimeMode: "auto" }, ...more } as never);

const frame = (id: string, name: string, more: object = {}) => ({ id, type: "frame", name, x: 100, y: 200, width: 400, height: 300, isDeleted: false, customData: { dummyplane: { kind: "group", role: "backend", pantheon: "marvel", folded: false } }, ...more });
const card = (id: string, frameId: string | null) => ({ id, type: "embeddable", x: 0, y: 0, width: 5, height: 5, isDeleted: false, frameId, customData: { kind: "terminal" } });
const chat = (threadId: string) => JSON.stringify({ title: "", name: threadId, agent: "claude", cwd: "C:/api", shell: "default", command: "", engine: { threadId, model: "m", mode: "auto", launched: true } });
const record = (id: string, group: { id: string; name: string } | null) => ({ id, projectId: "api", title: id, group, archivedAt: null });
const records = (...all: ReturnType<typeof record>[]) => {
  const shell = emptyShell;
  shellStore.setState({ shell: { ...shell, projects: { api: { id: "api", workspaceRoot: "C:/api" } }, records: Object.fromEntries(all.map((one) => [one.id, one])) } as never });
};

let scenes: Record<string, object[]>;
beforeEach(async () => {
  Object.assign(world, { placed: [], asked: [], places: true, refuses: null });
  vi.spyOn(console, "warn").mockImplementation(() => {});
  // The group's card is on "a2", which was not opened this run.
  scenes = { a1: [frame("f-one", "Here"), card("ada", "f-one")], a2: [frame("f-two", "Sign-in"), card("bea", "f-two")] };
  const nodes: Record<string, object[]> = { a1: [{ id: "ada", kind: "terminal", payloadJson: chat("t-ada") }], a2: [{ id: "bea", kind: "terminal", payloadJson: chat("t-bea") }] };
  mockIPC((cmd, raw) => {
    const args = (raw ?? {}) as { id: string };
    if (cmd === "list_workspaces") return ["a1", "a2"].map((id, position) => ({ id, projectId: "a", name: id, position, pantheon: null, kind: "canvas", folder: null }));
    if (cmd === "agent_nodes") return ["a1", "a2"].flatMap((workspaceId) => nodes[workspaceId].map((row) => ({ ...row, workspaceId })));
    if (cmd === "list_closed_workspaces") return [];
    if (cmd === "load_workspace") return { elementsJson: JSON.stringify(scenes[args.id]), appStateJson: null, files: [], nodes: nodes[args.id] };
    return null;
  });
  projectsStore.setState({ projects: [{ id: "a", name: "a", path: "C:/api", lastOpenedAt: 0, missing: false } as Project] });
  await workspacesStore.getState().load("a");
  records(record("t-ada", { id: "dp-f-one", name: "Here" }), record("t-bea", { id: "dp-f-two", name: "Sign-in" }), record("t-list", { id: "mine", name: "Mine" }));
});
afterEach(() => {
  clearMocks();
  vi.restoreAllMocks();
  for (const id of ["a1", "a2"]) forgetScene(id);
  forgetReadProjects();
  nodesStore.setState({ nodes: {} });
  canvasAgentsStore.setState({ byProject: {} });
  joiningStore.setState({ threads: new Set() });
});

it("puts the card in the group's frame, on the canvas that holds it, though it was not opened this run", async () => {
  expect(cachedElements("a2")).toBeUndefined();
  noteGroupStart({ threadId: "t-new", group: "dp-f-two" });
  expect(await launch()).toMatchObject({ kind: "payload" });
  expect(world.placed).toEqual([{ workspaceId: "a2", groupId: "f-two" }]);
});

it("keeps the chat out of the list until its thread stands in the group, asked as soon as the engine has it", async () => {
  noteGroupStart({ threadId: "t-new", group: "dp-f-two" });
  const answer = await launch();
  // The gate takes no group: it is never sent with the launch.
  expect(answer).toMatchObject({ kind: "payload", payload: { threadId: "t-new" } });
  expect((answer as { payload: object }).payload).not.toHaveProperty("group");
  expect(world.asked).toEqual([]);
  expect([...joiningStore.getState().threads]).toEqual(["t-new"]);
  const others = Object.values(shellStore.getState().shell.records) as ReturnType<typeof record>[];
  records(...others, record("t-new", null));
  expect(world.asked).toEqual([["t-new", { id: "dp-f-two", name: "Sign-in" }]]);
  await vi.waitFor(() => expect(joiningStore.getState().threads.has("t-new")).toBe(true));
  records(...others, record("t-new", { id: "dp-f-two", name: "Sign-in" }));
  expect(joiningStore.getState().threads.size).toBe(0);
});

it("sets the thread in a group the person made in the list, which has no frame, and leaves the card free", async () => {
  noteGroupStart({ threadId: "t-new", group: "mine" });
  await launch();
  expect(world.placed).toEqual([{ workspaceId: "a1", groupId: null }]);
  records(record("t-new", null));
  expect(world.asked).toEqual([["t-new", { id: "mine", name: "Mine" }]]);
});

it.each([["a canvas's", "dp-f-gone"], ["one of the list's", "gone"]])("starts the chat in no group when the group is gone since: %s", async (_, group) => {
  noteGroupStart({ threadId: "t-new", group });
  expect(await launch()).toMatchObject({ kind: "payload" });
  expect(world.placed).toEqual([{ workspaceId: "a1", groupId: null }]);
  expect(joiningStore.getState().threads.size).toBe(0);
  records(record("t-new", null));
  expect(world.asked).toEqual([]);
});

it("is of that one launch: another, and the same thread again, go where the view stands", async () => {
  noteGroupStart({ threadId: "t-new", group: "dp-f-two" });
  await launch("t-other");
  expect(world.placed).toEqual([{ workspaceId: "a1", groupId: undefined }]);
});

it("lists the chat all the same when the launch is refused, or the engine refuses the group", async () => {
  world.places = false;
  noteGroupStart({ threadId: "t-new", group: "dp-f-two" });
  expect(await launch()).toMatchObject({ kind: "refuse" });
  expect(joiningStore.getState().threads.size).toBe(0);
  Object.assign(world, { places: true, refuses: "no such group" });
  noteGroupStart({ threadId: "t-new", group: "dp-f-two" });
  await launch();
  records(record("t-new", null));
  await vi.waitFor(() => expect(joiningStore.getState().threads.size).toBe(0));
});

it("reads what the page says, and trusts none of it", () => {
  for (const said of [null, "x", { threadId: 1, group: "dp-f" }, { threadId: "t", group: { id: "dp-f" } }, { threadId: "t", group: "../x" }, { threadId: "t".repeat(200), group: "dp-f" }]) expect(noteGroupStart(said)).toBeNull();
  expect(noteGroupStart({ threadId: "t", group: "dp-f" })).toBe("t");
});

// The first message of a chat in a worktree just made, the agents' folder outside the project: no card holds it yet.
const inWorktree = (worktreePath: string) => launch("t-new", { payload: { threadId: "t-new", projectId: "api", modelSelection: { model: "claude-opus-5-5" }, runtimeMode: "auto", workspaceStrategy: { type: "existing_worktree", worktreePath } } });

it("starts in a worktree git lists for the project, on a canvas of that project", async () => {
  expect(await inWorktree("D:/agents/api/fix")).toMatchObject({ kind: "payload" });
  expect(git.names).toHaveBeenCalledWith("C:/api");
  expect(world.placed).toEqual([{ workspaceId: "a1", groupId: undefined }]);
});

it.each([
  ["a folder of a stranger's", "D:/elsewhere/secret"],
  ["the folder above a worktree", "D:/agents/api"],
  ["a folder under one", "D:/agents/api/fix/sub"],
  ["a path that steps out", "D:/agents/api/fix/../../elsewhere"],
  ["a path that steps out and back", "D:/agents/api/other/../fix"],
])("refuses %s, though the page names it", async (_, path) => {
  expect(await inWorktree(path)).toMatchObject({ kind: "refuse" });
  expect(world.placed).toEqual([]);
});

it("asks git nothing for a project that is not dummyPlane's", async () => {
  git.names.mockClear();
  shellStore.setState({ shell: { ...shellStore.getState().shell, projects: { api: { id: "api", workspaceRoot: "D:/theirs" } } } as never });
  expect(await inWorktree("D:/agents/api/fix")).toMatchObject({ kind: "refuse" });
  expect(git.names).not.toHaveBeenCalled();
});

it("titles the card of a worktree chat by the words typed for it, once", async () => {
  keepWorktreeWords("D:/agents/api/fix", "Fix the footer");
  await inWorktree("D:/agents/api/fix");
  expect(world.placed[0]!.title).toBe("Fix the footer");
  expect(worktreeWords("D:/agents/api/fix")).toBeUndefined();
});
