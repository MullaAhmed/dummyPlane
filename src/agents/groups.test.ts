// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { agentPresetsStore } from "@/agentPresets/store";
import { readAgentPreset } from "@/agentPresets/types";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { canvasStore } from "@/canvas/canvasStore";
import { createGroupFrame, withGroupFolded } from "@/canvas/groups";
import { nestFrameAround } from "@/canvas/nests";
import { createNodeElement, toStoredKind, type NodeKind } from "@/canvas/nodeElement";
import { nodesStore, terminalOf } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { projectsStore, type Project } from "@/store/projects";
import { workspacesStore } from "@/store/workspaces";
import { toast } from "sonner";
import { cachedElements, forgetScene, rememberScene } from "@/canvas/sceneCache";
import { linkFor, withNoteLink, withNotesRevived } from "@/nodes/note/link";
import { markForAutostart, startUnseen } from "@/nodes/terminal/registry";
import { addAgentToGroup, closedGroup, closeGroup, closeStoredGroup, launchGroup, leaveGroup, leftGroup, renamedGroup, setGroupFolded, setGroupPantheon, setGroupSpeciality, showGroups, ungroup, ungrouped, withMemberJoined, withMemberLeft } from "./groups";
import { cellAt, frameAround, PADDING, PADDING_BOTTOM, PADDING_TOP } from "./groupLayout";
import { withNewNest } from "./nests";
import { announceArrival, arriveLaunched, quietly } from "./arrivals";
import { launchFolderStore } from "./launchFolder";
import { defaultLaunchOptions, launchAgent } from "./launchAgent";
import { addTerminal, removeFromStoredScene } from "./terminals";
import { isPutByHand } from "@/autonomy/deciderHome";

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "i" }, newElementWith: (e: object, patch: object) => ({ ...e, ...patch }) }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));
vi.mock("@/nodes/terminal/registry", () => ({ markForAutostart: vi.fn(), startUnseen: vi.fn(), disposeTerminal: vi.fn() }));
vi.mock("./arrivals", async (importOriginal) => ({ ...(await importOriginal<typeof import("./arrivals")>()), announceArrival: vi.fn(), arriveLaunched: vi.fn() }));
vi.mock("./naming", async (importOriginal) => ({ ...(await importOriginal<typeof import("./naming")>()), nameForNewAgent: vi.fn(() => Promise.resolve("Batman")) }));
vi.mock("./terminals", async (importOriginal) => ({ ...(await importOriginal<typeof import("./terminals")>()), addTerminal: vi.fn(() => Promise.resolve()) }));

interface Element {
  id: string;
  type: string;
  isDeleted?: boolean;
  frameId?: string | null;
  customData?: Record<string, unknown>;
  startBinding?: { elementId: string } | null;
  endBinding?: { elementId: string } | null;
}
let scene: Element[] = [];
beforeEach(() => {
  mockIPC(() => undefined);
  scene = [];
  projectsStore.setState({ projects: [], activeId: null });
  const api = {
    getSceneElements: () => scene,
    getSceneElementsIncludingDeleted: () => scene,
    updateScene: ({ elements }: { elements?: typeof scene }) => {
      if (elements) scene = elements;
    },
    getAppState: vi.fn(() => ({ width: 1400, height: 800 })),
    scrollToContent: vi.fn(),
  };
  canvasStore.setState({ api: api as unknown as ExcalidrawImperativeAPI });
  workspacesStore.setState({ activeId: "w1" });
});

it("staffs a mission's group with the names, folders and pantheon it is given, and says what it made", async () => {
  const made = await launchGroup(
    { name: "Mission Auth", role: "general", agents: ["claude", "claude"] },
    { cwd: "C:/code", shell: "default", title: "", command: "" },
    { x: 0, y: 0 },
    { pantheon: "egyptian", names: ["Batman", "Aquaman"], cwds: ["C:/w/auth-batman", "C:/w/auth-aquaman"] },
  );
  const frame = scene.find((e) => e.type === "frame");
  expect(made?.frameId).toBe(frame?.id);
  expect(made!.nodeIds.map((id) => [terminalOf(nodesStore.getState().nodes[id])?.name, terminalOf(nodesStore.getState().nodes[id])?.cwd])).toEqual([
    ["Batman", "C:/w/auth-batman"],
    ["Aquaman", "C:/w/auth-aquaman"],
  ]);
  expect(frame?.customData?.dummyplane).toMatchObject({ kind: "group", pantheon: "egyptian" });
});

it("sets a group's speciality as one undoable step, and leaves other frames alone", () => {
  const data = { kind: "group", role: "general", pantheon: "egyptian" };
  scene = [
    { id: "f1", type: "frame", customData: { dummyplane: data } },
    { id: "f2", type: "frame", customData: { dummyplane: data } },
    { id: "plain", type: "frame" },
  ];
  setGroupSpeciality("f1", "Frontend");
  expect(scene[0].customData?.dummyplane).toEqual({ ...data, speciality: "Frontend" });
  expect(scene[1].customData?.dummyplane).toEqual(data);
  setGroupSpeciality("plain", "Frontend");
  expect(scene[2].customData).toBeUndefined();
  setGroupSpeciality("f1", "");
  expect(scene[0].customData?.dummyplane).toEqual(data);
});

it("names the agents of a group from the pantheon it is composed with", async () => {
  const made = await launchGroup(
    { name: "Team", role: "general", agents: ["claude", "claude"], pantheon: "star-wars" },
    { cwd: "C:/code", shell: "default", title: "", command: "" },
    { x: 0, y: 0 },
  );
  const frame = scene.find((e) => e.type === "frame");
  expect(frame?.customData?.dummyplane).toMatchObject({ kind: "group", pantheon: "star-wars" });
  expect(made!.nodeIds.map((id) => terminalOf(nodesStore.getState().nodes[id])?.name)).toEqual(["Luke", "Leia"]);
});

it("changes a group's pantheon as one undoable step, and leaves other frames alone", () => {
  const data = { kind: "group", role: "general", pantheon: "dc", speciality: "API" };
  scene = [
    { id: "f1", type: "frame", customData: { dummyplane: data } },
    { id: "f2", type: "frame", customData: { dummyplane: data } },
    { id: "plain", type: "frame" },
  ];
  setGroupPantheon("f1", "marvel");
  expect(scene[0].customData?.dummyplane).toEqual({ ...data, pantheon: "marvel" });
  expect(scene[1].customData?.dummyplane).toEqual(data);
  setGroupPantheon("plain", "marvel");
  expect(scene[2].customData).toBeUndefined();
});

it("frames the groups it is given, and does nothing without one", () => {
  scene = [{ id: "f1", type: "frame" }, { id: "f2", type: "frame" }, { id: "t1", type: "embeddable" }];
  const scroll = vi.mocked(canvasStore.getState().api!.scrollToContent);
  showGroups([]);
  expect(scroll).not.toHaveBeenCalled();
  showGroups(["f1", "f2", "gone"]);
  expect(scroll.mock.calls[0][0]).toEqual([scene[0], scene[1]]);
});

it("shows a group too wide to read whole once, for all its agents to start, then frames its first terminals (review)", async () => {
  const api = canvasStore.getState().api!;
  vi.mocked(api.getAppState).mockReturnValue({ width: 1440, height: 900 } as never);
  const made = await launchGroup(
    { name: "Mission Auth", role: "general", agents: ["claude", "claude", "claude", "claude"] },
    { cwd: "C:/code", shell: "default", title: "", command: "" },
    { x: 0, y: 0 },
    { pantheon: "egyptian", names: ["Batman", "Aquaman", "Cyborg", "Flash"], cwds: ["C:/a", "C:/b", "C:/c", "C:/d"] },
  );
  const scroll = vi.mocked(api.scrollToContent);
  await vi.waitFor(() => expect(scroll.mock.calls.length).toBeGreaterThan(1));
  const first = scroll.mock.calls[0][0] as unknown as { id: string }[];
  expect(first.map((e) => e.id)).toEqual([made!.frameId]);
  const last = scroll.mock.calls[scroll.mock.calls.length - 1][0] as unknown as { id: string }[];
  expect(last.map((e) => e.id)).toEqual(made!.nodeIds.slice(0, last.length));
  expect(last.length).toBeLessThan(4);
});

describe("a group that arrives on its own (nobody asked for it)", () => {
  const staffing = { pantheon: "egyptian", names: ["Batman", "Aquaman"], cwds: ["C:/a", "C:/b"] };
  const options = { cwd: "C:/code", shell: "default" as const, title: "", command: "" };

  beforeEach(() => {
    vi.mocked(startUnseen).mockClear();
    vi.mocked(announceArrival).mockClear();
  });

  it("leaves the view alone, starts its agents where they are, and tells of them in one notice", async () => {
    const api = canvasStore.getState().api!;
    vi.mocked(api.scrollToContent).mockClear();
    const made = await launchGroup({ name: "Mission Auth", role: "general", agents: ["claude", "claude"] }, options, { x: 0, y: 0 }, staffing, quietly("mission"));
    expect(made?.nodeIds).toHaveLength(2);
    expect(api.scrollToContent).not.toHaveBeenCalled();
    // After the wait Excalidraw is given to mount what is in sight and start it, sized.
    await vi.waitFor(() => expect(startUnseen).toHaveBeenCalledTimes(2));
    expect(startUnseen).toHaveBeenCalledWith(made!.nodeIds[0], expect.objectContaining({ name: "Batman" }));
    expect(announceArrival).toHaveBeenCalledWith("w1", "mission", [
      { nodeId: made!.nodeIds[0], name: "Batman" },
      { nodeId: made!.nodeIds[1], name: "Aquaman" },
    ]);
  });

  it("is shown whole when the user launched it, as before: the canvas starts the agents, nothing is announced", async () => {
    const api = canvasStore.getState().api!;
    vi.mocked(api.scrollToContent).mockClear();
    await launchGroup({ name: "Team", role: "general", agents: ["claude", "claude"] }, options, { x: 0, y: 0 });
    expect(api.scrollToContent).toHaveBeenCalled();
    expect(startUnseen).not.toHaveBeenCalled();
    expect(announceArrival).not.toHaveBeenCalled();
  });
});

it("grants the agents of a staffed group a typed mission's scratch folder where their CLI takes folders, and none without one", async () => {
  const options = { cwd: "C:/code", shell: "default" as const, title: "", command: "" };
  const staffing = { pantheon: "egyptian", names: ["Batman", "Aquaman"], cwds: ["C:/a", "C:/b"] };
  const payloadOf = (id: string) => terminalOf(nodesStore.getState().nodes[id]);
  const granted = await launchGroup({ name: "Mission Audit", role: "general", agents: ["claude", "codex"] }, options, { x: 0, y: 0 }, { ...staffing, addDirs: ["C:/Temp/dummyplane/p1/audit"] });
  expect(payloadOf(granted!.nodeIds[0])?.addDirs).toEqual(["C:/Temp/dummyplane/p1/audit"]);
  // Codex takes `--add-dir` too (AN-25); a CLI whose launch takes no folders gets none.
  expect(payloadOf(granted!.nodeIds[1])?.addDirs).toEqual(["C:/Temp/dummyplane/p1/audit"]);
  const aider = await launchGroup({ name: "Mission Audit", role: "general", agents: ["aider"] }, options, { x: 0, y: 0 }, { ...staffing, addDirs: ["C:/Temp/dummyplane/p1/audit"] });
  expect(payloadOf(aider!.nodeIds[0])?.addDirs).toBeUndefined();
  const plain = await launchGroup({ name: "Mission Auth", role: "general", agents: ["claude", "claude"] }, options, { x: 0, y: 0 }, staffing);
  expect(payloadOf(plain!.nodeIds[0])).not.toHaveProperty("addDirs");
});

it("gives each agent of a staffed group the model the router chose, else the person's Claude's (backlog 27 oct)", async () => {
  const made = await launchGroup(
    { name: "Mission Auth", role: "general", agents: ["claude", "claude"] },
    { cwd: "C:/code", shell: "default", title: "", command: "" },
    { x: 0, y: 0 },
    { pantheon: "egyptian", names: ["Batman", "Aquaman"], cwds: ["C:/a", "C:/b"], models: ["opus", undefined] },
  );
  // Chats now: the model is the one the engine runs each on.
  expect(made!.nodeIds.map((id) => terminalOf(nodesStore.getState().nodes[id])?.engine?.model)).toEqual(["opus", "claude-sonnet-5-6"]);
});

it("starts each agent of a staffed group without what its Fleet turned off, as a Claude agent only", async () => {
  const extensions = { skillsOff: ["commit"], plugins: { "caveman@caveman": false } };
  const made = await launchGroup(
    { name: "Mission Auth", role: "general", agents: ["claude", "codex"] },
    { cwd: "C:/code", shell: "default", title: "", command: "" },
    { x: 0, y: 0 },
    { pantheon: "egyptian", names: ["Batman", "Aquaman"], cwds: ["C:/a", "C:/b"], extensions },
  );
  const [claude, codex] = made!.nodeIds.map((id) => terminalOf(nodesStore.getState().nodes[id]));
  expect(claude?.extensions).toEqual(extensions);
  expect(codex).not.toHaveProperty("extensions");
});

describe("a scene not on screen", () => {
  const options = { cwd: "C:/code", shell: "default" as const, title: "", command: "" };
  const saved = () => saves[saves.length - 1];
  let saves: { elementsJson: string; nodeIds: string[] }[];

  beforeEach(() => {
    saves = [];
    vi.mocked(startUnseen).mockClear();
    mockIPC((cmd, args) => {
      if (cmd === "save_scene") saves.push(args as (typeof saves)[number]);
      return undefined;
    });
    workspacesStore.setState({ activeId: "other" });
    rememberScene("w1", [{ id: "kept", type: "embeddable", isDeleted: false, x: 0, y: 0, width: 10, height: 10, customData: { kind: "terminal" } }] as never, {} as never, {}, []);
  });

  it("makes a group in the stored scene, saves every node, and starts its agents: nothing mounts them", async () => {
    const scroll = vi.mocked(canvasStore.getState().api!.scrollToContent);
    scroll.mockClear();
    const made = await launchGroup({ name: "Mission Auth", role: "general", agents: ["claude"] }, options, { x: 0, y: 0 }, { pantheon: "egyptian", names: ["Batman"], cwds: ["C:/w/batman"], workspaceId: "w1" });
    const ids = cachedElements("w1")!.map((e) => e.id);
    expect(ids).toEqual(expect.arrayContaining(["kept", made!.frameId, made!.nodeIds[0]]));
    expect(scene).toEqual([]);
    expect(scroll).not.toHaveBeenCalled();
    expect(startUnseen).toHaveBeenCalledWith(made!.nodeIds[0], expect.objectContaining({ cwd: "C:/w/batman" }));
    // The save purges the rows of nodes it does not list.
    expect(saved().nodeIds).toEqual(expect.arrayContaining(["kept", made!.nodeIds[0]]));
    forgetScene("w1");
  });

  it("adds a terminal to it, and starts it", async () => {
    const payload = { title: "", name: "Thor", agent: "claude" as const, cwd: "C:/w/thor", shell: "default" as const, command: "" };
    const { addTerminal } = await vi.importActual<typeof import("./terminals")>("./terminals");
    const id = await addTerminal("w1", payload, { x: 0, y: 0 });
    expect(cachedElements("w1")!.map((e) => e.id)).toContain(id);
    expect(startUnseen).toHaveBeenCalledWith(id, payload);
    forgetScene("w1");
  });

  it("closes a group there with its terminals and wires, and frees them", async () => {
    const { disposeTerminal } = await import("@/nodes/terminal/registry");
    nodesStore.getState().forgetWorkspace("w1");
    const wire = { id: "w", type: "arrow", isDeleted: false, customData: { dummyplane: { kind: "wire" } }, startBinding: { elementId: "chef" }, endBinding: { elementId: "f1" } };
    rememberScene(
      "w1",
      [
        { id: "kept", type: "embeddable", isDeleted: false, frameId: null, customData: { kind: "terminal" } },
        { id: "f1", type: "frame", isDeleted: false, frameId: null, customData: { dummyplane: { kind: "group", role: "general", pantheon: "egyptian" } } },
        { id: "t1", type: "embeddable", isDeleted: false, frameId: "f1", customData: { kind: "terminal" } },
        wire,
      ] as never,
      {} as never,
      {},
      [],
    );
    closeStoredGroup("w1", "f1");
    expect(cachedElements("w1")!.filter((e) => e.isDeleted).map((e) => e.id)).toEqual(["f1", "t1", "w"]);
    expect(disposeTerminal).toHaveBeenCalledWith("t1");
    expect(disposeTerminal).not.toHaveBeenCalledWith("f1");
    await vi.waitFor(() => expect(saved()?.nodeIds).toEqual(["kept"]));
    forgetScene("w1");
  });

  it("takes every note of a terminal removed there with it, written or empty, marked so that an undo brings them back; another terminal's note stays", () => {
    const at = (kind: NodeKind, id: string, x: number) => ({ ...createNodeElement(kind, { x, y: 0 }), id }) as unknown as ExcalidrawElement;
    const noteOf = (id: string, host: ExcalidrawElement, x: number) =>
      ({ ...at("note", id, x), customData: withNoteLink(at("note", id, x).customData, linkFor(host.id, at("note", id, x), host)) }) as unknown as ExcalidrawElement;
    const host = at("terminal", "t1", 0);
    const other = at("terminal", "t2", 3000);
    rememberScene("w1", [host, other, noteOf("empty", host, 800), noteOf("written", host, 1100), noteOf("theirs", other, 3800)], {} as never, {}, []);
    removeFromStoredScene("w1", new Set(["t1"]));
    const stored = cachedElements("w1")!;
    const byId = (id: string) => stored.find((e) => e.id === id)!;
    expect(["t1", "empty", "written", "t2", "theirs"].map((id) => byId(id).isDeleted)).toEqual([true, true, true, false, false]);
    expect(["empty", "written"].map((id) => byId(id).customData?.leftWithHost)).toEqual([true, true]);
    expect(nodesStore.getState().isClosed("written")).toBe(true);
    // Brought back with the terminal (an Undo of the close), the notes come back beside it, once.
    const back = withNotesRevived(stored.map((e) => (e.id === "t1" ? { ...e, isDeleted: false } : e)));
    expect(back.map((e) => [e.id, e.isDeleted])).toEqual([["t1", false], ["t2", false], ["empty", false], ["written", false], ["theirs", false]]);
    forgetScene("w1");
  });

  it("leaves a scene on screen to its canvas", () => {
    workspacesStore.setState({ activeId: "w1" });
    scene = [{ id: "t1", type: "embeddable" }];
    removeFromStoredScene("w1", new Set(["t1"]));
    expect(scene[0].isDeleted).toBeUndefined();
    forgetScene("w1");
  });
});

it("closes a group with the wires that led to it (final review H2)", () => {
  const wire = (id: string, to: string): Element => ({ id, type: "arrow", customData: { dummyplane: { kind: "wire" } }, startBinding: { elementId: "chef" }, endBinding: { elementId: to } });
  scene = [
    { id: "f1", type: "frame", customData: { dummyplane: { kind: "group", role: "general", pantheon: "egyptian" } } },
    { id: "t1", type: "embeddable", frameId: "f1", customData: { kind: "terminal" } },
    wire("w1", "f1"),
    wire("w2", "t1"),
    wire("w3", "ailleurs"),
  ];
  closeGroup("f1");
  expect(scene.filter((e) => e.isDeleted).map((e) => e.id)).toEqual(["f1", "t1", "w1", "w2"]);
});

it("leaves the outputs its agents showed when it closes a group, in no frame, as closing their agent alone does", async () => {
  const wire: Element = { id: "w", type: "arrow", customData: { dummyplane: { kind: "wire" } }, startBinding: { elementId: "t1" }, endBinding: { elementId: "o1" } };
  const group = () => [
    { id: "t1", type: "embeddable", isDeleted: false, frameId: "f1", customData: { kind: "terminal" } },
    { id: "o1", type: "embeddable", isDeleted: false, frameId: "f1", customData: { kind: "output" } },
    { id: "f1", type: "frame", isDeleted: false, frameId: null, customData: { dummyplane: { kind: "group", role: "general", pantheon: "egyptian" } } },
    wire,
  ];
  scene = group() as never;
  closeGroup("f1");
  expect(scene.filter((e) => e.isDeleted).map((e) => e.id)).toEqual(["t1", "f1", "w"]);
  expect(scene.find((e) => e.id === "o1")).toMatchObject({ frameId: null });
  expect(scene.find((e) => e.id === "o1")?.isDeleted).toBeFalsy();
  // In a scene not on screen too.
  workspacesStore.setState({ activeId: "other" });
  rememberScene("w1", group() as never, {} as never, {}, []);
  try {
    closeStoredGroup("w1", "f1");
    const stored = cachedElements("w1")!;
    expect(stored.filter((e) => e.isDeleted).map((e) => e.id)).toEqual(["t1", "f1", "w"]);
    expect(stored.find((e) => e.id === "o1")).toMatchObject({ isDeleted: false, frameId: null });
  } finally {
    forgetScene("w1");
  }
});

it("leaves a board that stood in a group when the group closes, in no frame, as it leaves the outputs", () => {
  const group = () => [
    { id: "t1", type: "embeddable", isDeleted: false, frameId: "f1", customData: { kind: "terminal" } },
    { id: "b1", type: "embeddable", isDeleted: false, frameId: "f1", customData: { kind: "kanban", attachedTo: "t1" } },
    { id: "f1", type: "frame", isDeleted: false, frameId: null, customData: { dummyplane: { kind: "group", role: "general", pantheon: "egyptian" } } },
  ];
  scene = group() as never;
  closeGroup("f1");
  expect(scene.filter((e) => e.isDeleted).map((e) => e.id)).toEqual(["t1", "f1"]);
  expect(scene.find((e) => e.id === "b1")).toMatchObject({ isDeleted: false, frameId: null });
  workspacesStore.setState({ activeId: "other" });
  rememberScene("w1", group() as never, {} as never, {}, []);
  try {
    closeStoredGroup("w1", "f1");
    expect(cachedElements("w1")!.find((e) => e.id === "b1")).toMatchObject({ isDeleted: false, frameId: null });
  } finally {
    forgetScene("w1");
  }
});

it("folds and unfolds a group as one undoable step, keeping everything else", () => {
  const data = { kind: "group", role: "general", pantheon: "egyptian", speciality: "API" };
  scene = [{ id: "f1", type: "frame", customData: { dummyplane: data } }, { id: "plain", type: "frame" }, { id: "t1", type: "embeddable", customData: { kind: "terminal" }, frameId: "f1" } as never];
  setGroupFolded("f1", true);
  // Hidden agents cannot be selected, moved or deleted by a click on their empty cell.
  expect((scene[2] as { locked?: boolean }).locked).toBe(true);
  expect(scene[0].customData?.dummyplane).toEqual({ ...data, folded: true });
  setGroupFolded("plain", true);
  expect(scene[1].customData).toBeUndefined();
  setGroupFolded("f1", false);
  expect(scene[0].customData?.dummyplane).toEqual(data);
  expect((scene[2] as { locked?: boolean }).locked).toBe(false);
});

it("adds an agent to a folded group in one scene write, its own: the group unfolds, its hidden agents are unlocked and the new one takes a cell, one undo", async () => {
  const data = { kind: "group", role: "general", pantheon: "egyptian", folded: true };
  const geometry = { x: 0, y: 0, width: 800, height: 500 };
  const terminal = { id: "t1", type: "embeddable", customData: { kind: "terminal" }, frameId: "f1", locked: true, x: 30, y: 60, width: 300, height: 200 };
  scene = [{ id: "f1", type: "frame", ...geometry, customData: { dummyplane: data } }, terminal] as never;
  canvasStore.setState({ frames: [{ id: "f1", name: "G", ...geometry, group: { role: "general", pantheon: "egyptian", folded: true }, memberIds: ["t1"] }] as never });
  workspacesStore.setState({ activeId: "w1" });
  const written = vi.spyOn(canvasStore.getState().api!, "updateScene");
  await addAgentToGroup("f1", "shell");
  // The scene is written by addTerminal alone, from the `place` it is handed: no unfolding step of its own before it, which a second undo would undo apart.
  expect(written).not.toHaveBeenCalled();
  const place = vi.mocked(addTerminal).mock.lastCall![5]!;
  const added = { id: "n1", type: "embeddable", customData: { kind: "terminal" }, x: 0, y: 0, width: 300, height: 200 };
  const after = place(scene as never, added as never) as unknown as (Element & { locked?: boolean; x: number; y: number })[];
  expect(after.find((e) => e.id === "f1")!.customData?.dummyplane).not.toHaveProperty("folded");
  expect(after.find((e) => e.id === "t1")!.locked).toBe(false);
  expect(after.find((e) => e.id === "n1")).toMatchObject({ frameId: "f1" });
});

it("adds an agent to an unfolded group where it stands: its members are left as they are", async () => {
  const geometry = { x: 0, y: 0, width: 800, height: 500 };
  const terminal = { id: "t1", type: "embeddable", customData: { kind: "terminal" }, frameId: "f1", x: 30, y: 60, width: 300, height: 200 };
  scene = [{ id: "f1", type: "frame", ...geometry, customData: { dummyplane: { kind: "group", role: "general", pantheon: "egyptian" } } }, terminal] as never;
  canvasStore.setState({ frames: [{ id: "f1", name: "G", ...geometry, group: { role: "general", pantheon: "egyptian" }, memberIds: ["t1"] }] as never });
  await addAgentToGroup("f1", "shell");
  const place = vi.mocked(addTerminal).mock.lastCall![5]!;
  const added = { id: "n1", type: "embeddable", customData: { kind: "terminal" }, x: 0, y: 0, width: 300, height: 200 };
  const after = place(scene as never, added as never) as unknown as (Element & { locked?: boolean })[];
  expect(after.find((e) => e.id === "t1")).toBe(scene.find((e) => e.id === "t1"));
  expect(after.find((e) => e.id === "n1")).toMatchObject({ frameId: "f1" });
});

it("adds an agent at the ring's press point to the group's free cell nearest it, and with no point to the first one", async () => {
  // Three cells side by side, all free: the alignment rule takes the left one, a press over the right one takes that one.
  const geometry = { x: 0, y: 0, width: 2 * 32 + 3 * 720 + 2 * 32, height: 48 + 440 + 56 };
  scene = [{ id: "f1", type: "frame", ...geometry, customData: { dummyplane: { kind: "group", role: "general", pantheon: "egyptian" } } }] as never;
  canvasStore.setState({ frames: [{ id: "f1", name: "G", ...geometry, group: { role: "general", pantheon: "egyptian" }, memberIds: [] }] as never });
  workspacesStore.setState({ activeId: "w1" });
  const added = { id: "n1", type: "embeddable", customData: { kind: "terminal" }, x: 0, y: 0, width: 720, height: 440 };
  const placedAt = () => {
    const place = vi.mocked(addTerminal).mock.lastCall![5]!;
    return (place(scene as never, added as never) as unknown as (Element & { x: number; y: number })[]).find((e) => e.id === "n1")!;
  };
  await addAgentToGroup("f1", "shell", { x: 1900, y: 300 });
  expect(vi.mocked(addTerminal).mock.lastCall![2]).toEqual({ x: 1900, y: 300 });
  expect(placedAt()).toMatchObject({ frameId: "f1", x: 32 + 2 * (720 + 32), y: 48 });
  await addAgentToGroup("f1", "shell");
  expect(placedAt()).toMatchObject({ frameId: "f1", x: 32, y: 48 });
  // A launch at a point inside the group (the canvas ring's, the placement ghost's) lands the same way.
  await launchAgent("shell", defaultLaunchOptions(), { x: 1900, y: 300 });
  expect(vi.mocked(addTerminal).mock.lastCall![3]).toBe("f1");
  expect(placedAt()).toMatchObject({ frameId: "f1", x: 32 + 2 * (720 + 32), y: 48 });
});

it("gives the agent added to a group the keyboard: the user asked for it", async () => {
  const geometry = { x: 0, y: 0, width: 800, height: 500 };
  scene = [{ id: "f1", type: "frame", ...geometry, customData: { dummyplane: { kind: "group", role: "general", pantheon: "egyptian" } } }] as never;
  canvasStore.setState({ frames: [{ id: "f1", name: "G", ...geometry, group: { role: "general", pantheon: "egyptian" }, memberIds: [] }] as never });
  vi.mocked(addTerminal).mockResolvedValueOnce("n1");
  vi.mocked(arriveLaunched).mockClear();
  await addAgentToGroup("f1", "shell");
  expect(arriveLaunched).toHaveBeenCalledExactlyOnceWith("n1");
});

it("does not fold a group whose agents have not started yet: a hidden agent never starts", () => {
  const data = { kind: "group", role: "general", pantheon: "egyptian" };
  scene = [{ id: "f1", type: "frame", customData: { dummyplane: data } }, { id: "t1", type: "embeddable", customData: { kind: "terminal" }, frameId: "f1" } as never];
  canvasStore.setState({ frames: [{ id: "f1", name: "G", x: 0, y: 0, width: 1, height: 1, group: { role: "general", pantheon: "egyptian" }, memberIds: ["t1"] }] as never });
  terminalStatusStore.getState().set("t1", { state: "starting" });
  setGroupFolded("f1", true);
  expect(scene[0].customData?.dummyplane).toEqual(data);
  expect(toast.error).toHaveBeenCalled();
  terminalStatusStore.getState().set("t1", { state: "running" });
  setGroupFolded("f1", true);
  expect(scene[0].customData?.dummyplane).toEqual({ ...data, folded: true });
});

describe("the folder agents of a group start in", () => {
  const openProject = async () => {
    projectsStore.setState({ projects: [{ id: "p1", name: "api", path: "D:\\code\\api", lastOpenedAt: 0, missing: false } as Project], activeId: "p1" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    workspacesStore.setState({
      projectId: "p1",
      workspaces: [{ id: "w1", projectId: "p1", name: "Workspace 1", position: 0, pantheon: null, kind: "canvas", folder: null }],
      activeId: "w1",
      status: "ready",
    });
    launchFolderStore.setState({ projectId: "p1", recent: [], loaded: true });
  };
  const plan = { name: "Team", role: "general" as const, agents: ["claude" as const] };
  const folderOf = (id: string) => terminalOf(nodesStore.getState().nodes[id])?.cwd;

  it("is the workspace's folder, for an agent added from the group's menu, titled by its last segment", async () => {
    await openProject();
    await launchFolderStore.getState().choose("D:\\work\\lib");
    scene = [{ id: "f1", type: "frame", customData: { dummyplane: { kind: "group", role: "general", pantheon: "egyptian" } } }];
    canvasStore.setState({ frames: [{ id: "f1", name: "G", x: 0, y: 0, width: 800, height: 500, group: { role: "general", pantheon: "egyptian" }, memberIds: [] }] as never });
    await addAgentToGroup("f1", "claude");
    expect(vi.mocked(addTerminal).mock.lastCall?.[1]).toMatchObject({ cwd: "D:\\work\\lib", title: "Claude · lib" });
  });

  it("is the workspace's too, for a group launched without options", async () => {
    await openProject();
    await launchFolderStore.getState().choose("D:\\work\\lib");
    const made = await launchGroup(plan, undefined, { x: 0, y: 0 });
    expect(folderOf(made!.nodeIds[0])).toBe("D:\\work\\lib");
  });

  it("is the project's, for a group launched without options in a workspace that picked no folder", async () => {
    await openProject();
    const made = await launchGroup(plan, undefined, { x: 0, y: 0 });
    expect(folderOf(made!.nodeIds[0])).toBe("D:\\code\\api");
  });

  it("is the one it is given, as its caller gives the launch folder", async () => {
    await openProject();
    const made = await launchGroup(plan, { cwd: "D:\\work\\lib", shell: "default", title: "", command: "" }, { x: 0, y: 0 });
    expect(folderOf(made!.nodeIds[0])).toBe("D:\\work\\lib");
  });
});

describe("Leave the group, and Ungroup", () => {
  const data = { kind: "group", role: "general", pantheon: "egyptian" };
  const terminalAt = (id: string, x: number, y: number, fields: Record<string, unknown> = {}) => ({
    id,
    type: "embeddable",
    isDeleted: false,
    frameId: "f1",
    groupIds: [],
    x,
    y,
    width: 720,
    height: 440,
    customData: { kind: "terminal" },
    ...fields,
  });
  const frame = (fields: Record<string, unknown> = {}) => ({ id: "f1", type: "frame", isDeleted: false, frameId: null, groupIds: [], x: 0, y: 0, width: 2000, height: 1000, customData: { dummyplane: data }, ...fields });
  // Two terminals side by side in the grid, a quick note written for the second one beside it.
  const left = () => terminalAt("t1", PADDING, PADDING_TOP);
  const right = () => terminalAt("t2", PADDING + 720 + 32, PADDING_TOP);
  const note = () => ({ ...terminalAt("n2", 1600, PADDING_TOP), width: 200, height: 160, customData: { kind: "note", note: { of: "t2", x: "right", dx: 16, y: "top", dy: 0 } } });
  const byId = (elements: readonly object[], id: string) => (elements as Element[]).find((e) => e.id === id) as Element & Record<string, unknown>;

  it("lets a terminal leave without moving, its note with it, and fits the frame to the one left", () => {
    const before = [frame(), left(), right(), note()];
    const after = leftGroup(before as never, "t2")!;
    expect(byId(after, "t2")).toMatchObject({ frameId: null, x: PADDING + 752, y: PADDING_TOP });
    expect(byId(after, "n2")).toMatchObject({ frameId: null, x: 1600 });
    expect(byId(after, "t1")).toBe(before[1]);
    expect(byId(after, "f1")).toMatchObject({ isDeleted: false, x: 0, y: 0, width: 720 + 2 * PADDING, height: 440 + PADDING_TOP + PADDING_BOTTOM });
  });

  it("takes the group away with its last terminal, the frame's other children set free", () => {
    const drawing = { id: "d1", type: "rectangle", isDeleted: false, frameId: "f1", groupIds: [], x: 900, y: 100, width: 50, height: 50 };
    const after = leftGroup([frame(), left(), drawing] as never, "t1")!;
    expect(byId(after, "f1").isDeleted).toBe(true);
    expect(byId(after, "t1").frameId).toBeNull();
    expect(byId(after, "d1").frameId).toBeNull();
  });

  it("lets a Fleet dragged into the frame leave it the same way", () => {
    const fleet = { ...terminalAt("chef", 1700, 600), customData: { kind: toStoredKind("fleet") } };
    const after = leftGroup([frame(), left(), fleet] as never, "chef")!;
    expect(byId(after, "chef").frameId).toBeNull();
    expect(byId(after, "f1")).toMatchObject({ isDeleted: false, width: 720 + 2 * PADDING });
  });

  it("unlocks a terminal that leaves a folded group: folding had locked it", () => {
    const folded = frame({ customData: { dummyplane: { ...data, folded: true } } });
    const after = leftGroup([folded, { ...left(), locked: true }, { ...right(), locked: true }] as never, "t2")!;
    expect(byId(after, "t2")).toMatchObject({ frameId: null, locked: false });
    expect(byId(after, "t1").locked).toBe(true);
  });

  it("does nothing for a node in no group", () => {
    expect(leftGroup([frame(), { ...left(), frameId: null }] as never, "t1")).toBeNull();
    expect(leftGroup([{ ...frame(), customData: undefined }, left()] as never, "t1")).toBeNull();
  });

  it("is one undoable step, the keyboard back on the canvas", () => {
    scene = [frame(), left(), right()] as never;
    const api = canvasStore.getState().api!;
    const update = vi.fn(api.updateScene);
    canvasStore.setState({ api: { ...api, updateScene: update } as never });
    leaveGroup("t2");
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0][0]).toMatchObject({ captureUpdate: "i" });
    expect(byId(scene, "t2").frameId).toBeNull();
    leaveGroup("t2");
    expect(update).toHaveBeenCalledTimes(1);
  });

  it("keeps a Decider it takes out where the user put it", () => {
    nodesStore.setState({ nodes: { t2: { workspaceId: "w1", kind: "terminal", payload: { decider: true } } as never } });
    try {
      scene = [frame(), left(), right()] as never;
      leaveGroup("t2");
      expect(isPutByHand(byId(scene, "t2") as never)).toBe(true);
    } finally {
      nodesStore.setState({ nodes: {} });
    }
  });

  it("unlocks the terminals of a folded group it ungroups", () => {
    scene = [frame({ customData: { dummyplane: { ...data, folded: true } } }), { ...left(), locked: true }] as never;
    ungroup("f1");
    expect(byId(scene, "f1").isDeleted).toBe(true);
    expect(byId(scene, "t1")).toMatchObject({ frameId: null, locked: false });
  });
});

describe("the repo's Default agent preset", () => {
  const options = { cwd: "C:/code", shell: "default" as const, title: "", command: "" };
  const lean = readAgentPreset({ id: "d1", name: "Lean" })!;

  beforeEach(() => {
    workspacesStore.setState({ projectId: "p1", activeId: "w1", workspaces: [{ id: "w1", projectId: "p1", name: "Main", position: 0, pantheon: null, kind: "canvas", folder: null }] });
    agentPresetsStore.setState({ byProject: { p1: { presets: [lean], defaultId: "d1", subagentDefaultId: null } }, status: { p1: "ready" }, deleted: {}, version: 1 });
  });
  afterEach(() => {
    agentPresetsStore.setState({ byProject: {}, status: {}, deleted: {}, version: 0 });
    workspacesStore.setState({ projectId: null, workspaces: [] });
  });

  const presetsOf = (nodeIds: readonly string[]) => nodeIds.map((id) => terminalOf(nodesStore.getState().nodes[id])?.presetId);

  it("starts the Claude agents of a group the user launches from it, not another CLI's", async () => {
    const made = await launchGroup({ name: "Team", role: "general", agents: ["claude", "codex", "claude"] }, options, { x: 0, y: 0 });
    expect(presetsOf(made!.nodeIds)).toEqual(["d1", undefined, "d1"]);
  });

  it("never starts a mission's staffed group from it: its agents keep their own setups", async () => {
    const staffing = { pantheon: "egyptian", names: ["Batman", "Aquaman"], cwds: ["C:/w/a", "C:/w/b"] };
    const made = await launchGroup({ name: "Mission Auth", role: "general", agents: ["claude", "claude"] }, options, { x: 0, y: 0 }, staffing, quietly("mission"));
    expect(presetsOf(made!.nodeIds)).toEqual([undefined, undefined]);
  });

  it("starts an agent the user adds to a group from it", async () => {
    const geometry = { x: 0, y: 0, width: 800, height: 500 };
    scene = [{ id: "f1", type: "frame", ...geometry, customData: { dummyplane: { kind: "group", role: "general", pantheon: "egyptian" } } }] as never;
    canvasStore.setState({ frames: [{ id: "f1", name: "G", ...geometry, group: { role: "general", pantheon: "egyptian" }, memberIds: [] }] as never });
    await addAgentToGroup("f1", "claude");
    expect(vi.mocked(addTerminal).mock.lastCall![1]).toMatchObject({ agent: "claude", presetId: "d1" });
  });
});

describe("pure forms", () => {
  /** A node of `kind` centered on (cx, cy), with the id its record goes by. */
  const el = (kind: NodeKind, id: string, cx: number, cy = 0, extra: Partial<ExcalidrawElement> = {}) =>
    ({ ...createNodeElement(kind, { x: cx, y: cy }), id, ...extra }) as unknown as ExcalidrawElement;
  /** `members` made children of a new group frame named `name`, fitted around them; the frame comes last. */
  const grouped = (name: string, members: ExcalidrawElement[], pantheon = "dc") => {
    const frame = createGroupFrame(frameAround(members), name, { role: "general", pantheon }) as unknown as ExcalidrawElement;
    return { frame, elements: [...members.map((m) => ({ ...m, frameId: frame.id }) as ExcalidrawElement), frame] };
  };
  const get = (elements: readonly ExcalidrawElement[], id: string) => elements.find((e) => e.id === id)!;
  const box = (e: ExcalidrawElement) => ({ x: e.x, y: e.y, width: e.width, height: e.height });
  const within = (child: ExcalidrawElement, frame: ExcalidrawElement) =>
    child.x >= frame.x && child.y >= frame.y && child.x + child.width <= frame.x + frame.width && child.y + child.height <= frame.y + frame.height;
  const output = async (id: string, source: string) => {
    await nodesStore.getState().create(id, { workspaceId: "w1", kind: "output", payload: { title: id, source, ui: "root = Stack([])", updatedAt: 1 } });
    return el("output", id, 9000, 3000);
  };
  /** A frame the user drew by hand: no group. */
  const handFrame = () => ({ ...(createGroupFrame({ x: 0, y: 0, width: 900, height: 700 }, "Sketch", { role: "general", pantheon: "dc" }) as unknown as ExcalidrawElement), customData: undefined }) as ExcalidrawElement;

  describe("renamedGroup", () => {
    it("names the group's frame, trimmed, and leaves every other element as it was", () => {
      const g = grouped("API", [el("terminal", "t1", 0), el("terminal", "t2", 1000)]);
      const next = renamedGroup(g.elements, g.frame.id, "  Core ")!;
      expect(next).not.toBe(g.elements);
      expect(get(next, g.frame.id)).toMatchObject({ name: "Core", isDeleted: false });
      for (const e of g.elements) if (e.id !== g.frame.id) expect(get(next, e.id)).toBe(e);
      // What it was given is untouched.
      expect(g.frame).toMatchObject({ name: "API" });
    });

    it("gives nothing to write for a blank name, the name it has, an unknown or deleted group, a frame drawn by hand, or what is no frame", () => {
      const g = grouped("API", [el("terminal", "t1", 0)]);
      expect(renamedGroup(g.elements, g.frame.id, "")).toBeNull();
      expect(renamedGroup(g.elements, g.frame.id, "   ")).toBeNull();
      expect(renamedGroup(g.elements, g.frame.id, "API")).toBeNull();
      expect(renamedGroup(g.elements, g.frame.id, "  API  ")).toBeNull();
      expect(renamedGroup(g.elements, "nowhere", "Core")).toBeNull();
      expect(renamedGroup(g.elements, "t1", "Core")).toBeNull();
      expect(renamedGroup(g.elements.map((e) => (e.id === g.frame.id ? ({ ...e, isDeleted: true } as ExcalidrawElement) : e)), g.frame.id, "Core")).toBeNull();
      const hand = handFrame();
      expect(renamedGroup([hand], hand.id, "Core")).toBeNull();
    });
  });

  describe("withMemberJoined", () => {
    it("puts a terminal in the group's first free cell, the frame grown to hold it, the members where they stood", () => {
      const g = grouped("API", [el("terminal", "robin", 1200)]);
      const kid = el("terminal", "kid", 6000);
      const next = withMemberJoined([kid, ...g.elements], g.frame.id, "kid")!;
      const cell = cellAt(g.frame, 0, 1);
      expect(get(next, "kid")).toMatchObject({ frameId: g.frame.id, x: cell.x, y: cell.y });
      expect(get(next, g.frame.id)).toMatchObject({ x: g.frame.x, y: g.frame.y, width: g.frame.width, height: cell.y + cell.height + PADDING_BOTTOM - g.frame.y });
      expect(get(next, "robin")).toBe(g.elements[0]);
      expect(get(next, g.frame.id).height).toBeGreaterThan(g.frame.height);
    });

    it("takes the cell a hole leaves before it grows the frame", () => {
      // Robin and Ace in the cells (0, 0) and (1, 0); one more goes under Robin, and the frame grows by that row.
      const g = grouped("API", [el("terminal", "robin", 1200), el("terminal", "ace", 1952)]);
      const next = withMemberJoined([el("terminal", "kid", 6000), ...g.elements], g.frame.id, "kid")!;
      expect(get(next, "kid")).toMatchObject({ x: cellAt(g.frame, 0, 1).x, y: cellAt(g.frame, 0, 1).y });
      // A frame of room in it: the new one goes in the hole, the frame stays.
      const roomy = grouped("Roomy", [el("terminal", "r1", 1200), el("terminal", "r2", 1200, 2000)]);
      const hole = withMemberJoined([el("terminal", "r3", 6000), ...roomy.elements], roomy.frame.id, "r3")!;
      expect(within(get(hole, "r3"), get(hole, roomy.frame.id))).toBe(true);
      expect(box(get(hole, roomy.frame.id))).toEqual(box(roomy.frame));
    });

    it("unfolds a folded group and unlocks its agents, as a link does", () => {
      const g = grouped("API", [el("terminal", "robin", 1200, 0, { locked: true })]);
      const frame = { ...g.frame, customData: withGroupFolded(g.frame.customData, true) } as ExcalidrawElement;
      const next = withMemberJoined([el("terminal", "kid", 6000), g.elements[0], frame], frame.id, "kid")!;
      expect((get(next, frame.id).customData?.dummyplane as Record<string, unknown>).folded).toBeUndefined();
      expect(get(next, "robin").locked).toBe(false);
      expect(get(next, "kid").frameId).toBe(frame.id);
    });

    it("brings the outputs the terminal showed along, each beside it in the group", async () => {
      const g = grouped("API", [el("terminal", "robin", 1200)]);
      const shown = await output("p-out-kid", "kid");
      const next = withMemberJoined([el("terminal", "kid", 6000), shown, ...g.elements], g.frame.id, "kid")!;
      const kid = get(next, "kid");
      expect(kid.frameId).toBe(g.frame.id);
      expect(get(next, "p-out-kid")).toMatchObject({ frameId: g.frame.id, x: kid.x + kid.width + 32, y: kid.y });
      expect(within(get(next, "p-out-kid"), get(next, g.frame.id))).toBe(true);
    });

    it("puts an output beside its agent when that agent is a member, else beside the group's last agent", async () => {
      const g = grouped("API", [el("terminal", "robin", 1200), el("terminal", "ace", 1952)]);
      const ofRobin = await output("p-out-robin", "robin");
      const ofAce = await output("p-out-ace", "ace");
      const ofKid = await output("p-out-kid2", "kid");
      const robin = get(g.elements, "robin");
      const ace = get(g.elements, "ace");
      const one = withMemberJoined([ofRobin, ...g.elements], g.frame.id, "p-out-robin")!;
      expect(get(one, "p-out-robin")).toMatchObject({ frameId: g.frame.id });
      expect(get(one, "p-out-robin").x).toBeGreaterThanOrEqual(robin.x + robin.width + 32);
      const two = withMemberJoined([ofAce, ...g.elements], g.frame.id, "p-out-ace")!;
      expect(get(two, "p-out-ace")).toMatchObject({ frameId: g.frame.id, x: ace.x + ace.width + 32, y: ace.y });
      // Its agent is no member: beside the last agent of the group, as an item the group takes in.
      const three = withMemberJoined([ofKid, ...g.elements], g.frame.id, "p-out-kid2")!;
      expect(get(three, "p-out-kid2")).toMatchObject({ frameId: g.frame.id, x: ace.x + ace.width + 32, y: ace.y });
      expect(within(get(three, "p-out-kid2"), get(three, g.frame.id))).toBe(true);
    });

    it("puts an item beside the group's last node when the group holds no agent, and takes a node whose frame was deleted as free", async () => {
      // A group of items alone (create_group makes one of an output and a file): an item joins beside its last node.
      const items = grouped("Docs", [await output("p-out-a", "nobody"), el("file", "p-file", 1200)]);
      const joining = await output("p-out-b", "nobody");
      const next = withMemberJoined([joining, ...items.elements], items.frame.id, "p-out-b")!;
      expect(next).not.toBeNull();
      expect(get(next, "p-out-b").frameId).toBe(items.frame.id);
      expect(within(get(next, "p-out-b"), get(next, items.frame.id))).toBe(true);
      // A link left to a frame deleted since (a partial Undo) stands in no frame: it joins as a loose one.
      const g = grouped("API", [el("terminal", "robin", 1200)]);
      const deleted = { ...handFrame(), id: "deleted-frame", isDeleted: true } as ExcalidrawElement;
      const stale = el("terminal", "kid", 6000, 0, { frameId: deleted.id });
      const joined = withMemberJoined([deleted, stale, ...g.elements], g.frame.id, "kid")!;
      expect(joined).not.toBeNull();
      expect(get(joined, "kid").frameId).toBe(g.frame.id);
    });

    it("takes the mark off an output the user had taken out of its agent's frame: it is put back on purpose", async () => {
      const g = grouped("API", [el("terminal", "robin", 1200)]);
      const shown = await output("p-out-kept", "robin");
      const marked = { ...shown, customData: { ...shown.customData, keptOut: true } } as ExcalidrawElement;
      const next = withMemberJoined([marked, ...g.elements], g.frame.id, "p-out-kept")!;
      expect(get(next, "p-out-kept").frameId).toBe(g.frame.id);
      expect(get(next, "p-out-kept").customData?.keptOut).toBeUndefined();
    });

    it("gives nothing to write for a Fleet, a quick note, a node already in a frame, a group of groups, a group that is not there, or what is no node", async () => {
      const g = grouped("API", [el("terminal", "robin", 1200)]);
      const other = grouped("Web", [el("terminal", "ace", 1200, 1500)], "marvel");
      const loose = [el("fleet", "chef", 6000), el("note", "n1", 6000, 1500), el("terminal", "kid", 6000, 3000), el("terminal", "gone", 6000, 5000, { isDeleted: true }), { ...el("terminal", "drawn", 0), type: "rectangle", customData: undefined } as ExcalidrawElement];
      const scene = [...loose, ...g.elements, ...other.elements];
      const join = (groupId: string, nodeId: string) => withMemberJoined(scene, groupId, nodeId);
      expect(join(g.frame.id, "chef")).toBeNull();
      expect(join(g.frame.id, "n1")).toBeNull();
      // Already a member, or a member of another group.
      expect(join(g.frame.id, "robin")).toBeNull();
      expect(join(g.frame.id, "ace")).toBeNull();
      expect(join(g.frame.id, "gone")).toBeNull();
      expect(join(g.frame.id, "drawn")).toBeNull();
      expect(join(g.frame.id, "nowhere")).toBeNull();
      expect(join("nowhere", "kid")).toBeNull();
      expect(join("kid", "kid")).toBeNull();
      // A group of groups takes groups only.
      const nest = withNewNest(scene, [g.frame.id, other.frame.id], "olympus");
      expect(withMemberJoined(nest.elements, nest.frame.id, "kid")).toBeNull();
      // A frame the user drew is no group.
      const hand = handFrame();
      expect(withMemberJoined([hand, el("terminal", "kid", 6000)], hand.id, "kid")).toBeNull();
      // A group with no agent has nothing for an item to stand beside.
      const empty = { ...g.frame, id: "empty-group" } as ExcalidrawElement;
      expect(withMemberJoined([empty, await output("p-out-empty", "kid")], empty.id, "p-out-empty")).toBeNull();
    });
  });

  describe("withMemberLeft", () => {
    it("lets an agent leave where it stands, the frame fitted to the one left", () => {
      const g = grouped("API", [el("terminal", "robin", 1200), el("terminal", "ace", 1952)]);
      const next = withMemberLeft(g.elements, "robin")!;
      expect(get(next, "robin")).toMatchObject({ frameId: null, ...box(get(g.elements, "robin")) });
      expect(get(next, "ace")).toBe(get(g.elements, "ace"));
      const frame = get(next, g.frame.id);
      expect(frame.isDeleted).toBe(false);
      expect(box(frame)).toEqual(frameAround([get(g.elements, "ace")]));
    });

    it("takes the group away with its last agent, setting the rest of its children free", async () => {
      const shown = { ...(await output("p-out-last", "robin")), x: 1592, y: -220 } as ExcalidrawElement;
      const note = { ...el("terminal", "scribble", 0), type: "rectangle", customData: undefined, x: 900, y: 100, width: 50, height: 50 } as ExcalidrawElement;
      const g = grouped("API", [el("terminal", "robin", 1200), shown, note]);
      const next = withMemberLeft(g.elements, "robin")!;
      expect(get(next, g.frame.id).isDeleted).toBe(true);
      expect(get(next, "robin").frameId).toBeNull();
      expect(get(next, "p-out-last").frameId).toBeNull();
      expect(get(next, "scribble").frameId).toBeNull();
      // An output that leaves with its agent is not one taken out of it.
      expect(get(next, "p-out-last").customData?.keptOut).toBeUndefined();
    });

    it("takes an output along with the agent it hangs on, unmarked, the other agents staying", async () => {
      const shown = { ...(await output("p-out-with", "robin")), x: 1592, y: -220 } as ExcalidrawElement;
      const g = grouped("API", [el("terminal", "robin", 1200), shown, el("terminal", "ace", 1952, 1500)]);
      const next = withMemberLeft(g.elements, "robin")!;
      expect(get(next, "robin").frameId).toBeNull();
      expect(get(next, "p-out-with").frameId).toBeNull();
      expect(get(next, "p-out-with").customData?.keptOut).toBeUndefined();
      expect(get(next, "ace").frameId).toBe(g.frame.id);
      expect(get(next, g.frame.id).isDeleted).toBe(false);
    });

    it("marks an output that leaves while its agent stays as kept out, and the frame fits the agent", async () => {
      const shown = { ...(await output("p-out-kept2", "robin")), x: 1592, y: -220 } as ExcalidrawElement;
      const g = grouped("API", [el("terminal", "robin", 1200), shown]);
      const next = withMemberLeft(g.elements, "p-out-kept2")!;
      expect(get(next, "p-out-kept2")).toMatchObject({ frameId: null, x: 1592, y: -220 });
      expect(get(next, "p-out-kept2").customData?.keptOut).toBe(true);
      expect(get(next, "robin").frameId).toBe(g.frame.id);
      expect(box(get(next, g.frame.id))).toEqual(frameAround([get(g.elements, "robin")]));
    });

    it("gives nothing to write for a node in no group, one in a frame the user drew, one that is deleted, or unknown", () => {
      const hand = handFrame();
      const scene = [el("terminal", "loose", 0), { ...el("terminal", "inHand", 1000), frameId: hand.id } as ExcalidrawElement, el("terminal", "gone", 2000, 0, { isDeleted: true }), hand];
      for (const id of ["loose", "inHand", "gone", "nowhere"]) expect(withMemberLeft(scene, id)).toBeNull();
    });

    it("leaves the nest of a group that went with its last agent fitted, or gone when fewer than two groups are left", () => {
      const one = grouped("API", [el("terminal", "robin", 1200)]);
      const two = grouped("Web", [el("terminal", "ace", 1200, 1500)], "marvel");
      const three = grouped("Docs", [el("terminal", "kid", 1200, 3000)], "greek");
      // Two groups: one is gone, the nest with it.
      const pair = withNewNest([...one.elements, ...two.elements], [one.frame.id, two.frame.id], "olympus");
      const goneNest = withMemberLeft(pair.elements, "robin")!;
      expect(get(goneNest, one.frame.id).isDeleted).toBe(true);
      expect(get(goneNest, pair.frame.id).isDeleted).toBe(true);
      expect(get(goneNest, "ace").frameId).toBe(two.frame.id);
      // Three groups: two are left, the nest fits them.
      const trio = withNewNest([...one.elements, ...two.elements, ...three.elements], [one.frame.id, two.frame.id, three.frame.id], "olympus");
      const fitted = withMemberLeft(trio.elements, "robin")!;
      expect(get(fitted, one.frame.id).isDeleted).toBe(true);
      expect(get(fitted, trio.frame.id).isDeleted).toBe(false);
      expect(box(get(fitted, trio.frame.id))).toEqual(nestFrameAround([get(fitted, two.frame.id), get(fitted, three.frame.id)]));
    });
  });

  describe("ungrouped and closedGroup", () => {
    it("are null for no live group: an unknown id, a node, a hand-drawn frame, a deleted group", () => {
      const g = grouped("API", [el("terminal", "robin", 1200)]);
      const hand = handFrame();
      const gone = g.elements.map((e) => (e.id === g.frame.id ? ({ ...e, isDeleted: true } as ExcalidrawElement) : e));
      for (const [elements, id] of [[g.elements, "nowhere"], [g.elements, "robin"], [[hand], hand.id], [gone, g.frame.id]] as const) {
        expect(ungrouped(elements, id)).toBeNull();
        expect(closedGroup(elements, id)).toBeNull();
      }
    });

    it("ungrouped: the frame goes, its children stay where they stand, the rest as it was", async () => {
      const shown = { ...(await output("p-out-ungrouped", "robin")), x: 1592, y: -220 } as ExcalidrawElement;
      const g = grouped("API", [el("terminal", "robin", 1200), shown]);
      const loose = el("terminal", "kid", 9000);
      const next = ungrouped([...g.elements, loose], g.frame.id)!;
      expect(get(next, g.frame.id).isDeleted).toBe(true);
      expect(get(next, "robin")).toMatchObject({ frameId: null, isDeleted: false, ...box(get(g.elements, "robin")) });
      expect(get(next, "p-out-ungrouped").frameId).toBeNull();
      expect(get(next, "kid")).toBe(loose);
    });

    it("closedGroup: the frame, its agents and their wires go, its output is freed where it stands", async () => {
      const shown = { ...(await output("p-out-closed", "robin")), x: 1592, y: -220 } as ExcalidrawElement;
      const g = grouped("API", [el("terminal", "robin", 1200), shown]);
      const wire = { id: "w-robin", type: "arrow", isDeleted: false, frameId: null, customData: { dummyplane: { kind: "wire" } }, startBinding: { elementId: "kid" }, endBinding: { elementId: "robin" } } as unknown as ExcalidrawElement;
      const kid = { ...el("terminal", "kid", 9000), boundElements: [{ id: "w-robin", type: "arrow" }, { id: "w-other", type: "arrow" }] } as ExcalidrawElement;
      const closed = closedGroup([...g.elements, kid, wire], g.frame.id)!;
      expect([...closed.going].sort()).toEqual([g.frame.id, "robin", "w-robin"].sort());
      for (const id of closed.going) expect(get(closed.elements, id).isDeleted).toBe(true);
      expect(get(closed.elements, "p-out-closed")).toMatchObject({ isDeleted: false, frameId: null });
      // The wire that went is off the list of the end that stays; nothing else is listed differently.
      expect(get(closed.elements, "kid")).toMatchObject({ isDeleted: false, boundElements: [{ id: "w-other", type: "arrow" }] });
    });
  });
});

it("opens a group of the person's Claude agents as chats, which nothing starts; a mission's too, on the mission's mode", async () => {
  const options = { cwd: "C:/code", shell: "default" as const, title: "", command: "" };
  vi.mocked(markForAutostart).mockClear();
  const mine = await launchGroup({ name: "Team", role: "general", agents: ["claude", "codex"] }, options, { x: 0, y: 0 });
  const [claude, codex] = mine!.nodeIds.map((id) => terminalOf(nodesStore.getState().nodes[id]));
  expect(claude?.engine).toMatchObject({ mode: "auto" });
  expect(codex?.engine).toBeUndefined();
  // Only the terminal is marked to start: the engine runs a chat at its first message.
  expect(vi.mocked(markForAutostart).mock.calls.map(([id]) => id)).toEqual([mine!.nodeIds[1]]);
  // A mission saved before Managers staffs its groups here: its Claude agents are chats too, its Codex a terminal.
  vi.mocked(markForAutostart).mockClear();
  const staffing = { pantheon: "egyptian", names: ["Batman", "Aquaman"], cwds: ["C:/a", "C:/b"], permission: "edits" as const };
  const team = await launchGroup({ name: "Mission Auth", role: "general", agents: ["claude", "codex"] }, options, { x: 0, y: 0 }, staffing, quietly("mission"));
  const [chat, terminal] = team!.nodeIds.map((id) => terminalOf(nodesStore.getState().nodes[id]));
  expect(chat?.engine).toMatchObject({ mode: "edits" });
  // Its permission stays: its kit refuses git push under it.
  expect(chat?.permission).toBe("edits");
  expect(terminal?.engine).toBeUndefined();
  expect(vi.mocked(markForAutostart).mock.calls.map(([id]) => id)).toEqual([team!.nodeIds[1]]);
});
