// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { canvasStore } from "@/canvas/canvasStore";
import { createNodeElement, type NodeKind } from "@/canvas/nodeElement";
import { cachedElements, editStoredScene, forgetScene, rememberScene } from "@/canvas/sceneCache";
import { linkFor, withNoteLink, withNotesLeft } from "@/nodes/note/link";
import { nodesStore } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import { quietlyRemoved, removeNodes } from "./nodeRemoval";
import { withBoardLink } from "./wires";

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" } }));

const element = (kind: NodeKind, id: string, x: number) => ({ ...createNodeElement(kind, { x, y: 0 }), id }) as unknown as ExcalidrawElement;
const frame = [element("terminal", "agent", 0), element("kanban", "board", 1200), element("note", "note", 2400)];
const withWire = () => withBoardLink(frame, "agent", "board");

/** The elements, a wire among them, as the scene stores them. */
let screen: readonly ExcalidrawElement[];
const updates: ExcalidrawElement[][] = [];
let saved: { cmd: string; id?: unknown }[] = [];

const find = (elements: readonly ExcalidrawElement[], id: string) => elements.find((e) => e.id === id)!;
const wireOf = (elements: readonly ExcalidrawElement[]) => elements.find((e) => e.type === "arrow")!;
const savedNodes = () => saved.filter((call) => call.cmd === "save_node").map((call) => call.id);

beforeEach(async () => {
  saved = [];
  mockIPC((cmd, args) => {
    saved.push({ cmd, id: (args as { id?: unknown } | undefined)?.id });
    return undefined;
  });
  workspacesStore.setState({ activeId: "w1" });
  screen = withWire();
  updates.length = 0;
  canvasStore.setState({
    api: {
      getSceneElements: () => screen.filter((e) => !e.isDeleted),
      getSceneElementsIncludingDeleted: () => screen,
      updateScene: ({ elements }: { elements: readonly ExcalidrawElement[] }) => {
        updates.push([...elements]);
        screen = elements;
      },
    } as never,
  });
  await nodesStore.getState().create("agent", { workspaceId: "w1", kind: "terminal", payload: { title: "", name: "Batman", agent: "claude", cwd: "C:/code", shell: "default", command: "" } });
  await nodesStore.getState().create("board", { workspaceId: "w1", kind: "kanban", payload: { title: "Sprint", columns: [{ id: "todo", title: "To do", cardIds: [] }], cards: {} } });
  await nodesStore.getState().create("note", { workspaceId: "w1", kind: "note", payload: { text: "Fix login" } });
  saved = [];
  quietlyRemoved.clear();
});

afterEach(() => {
  clearMocks();
  canvasStore.setState({ api: null });
});

describe("removeNodes, on the canvas on screen", () => {
  it("marks the node and the wires bound to it deleted in one write, and closes its row", () => {
    const removal = removeNodes("w1", ["board"])!;
    expect(removal.ids).toEqual(["board"]);
    expect(updates).toHaveLength(1);
    expect(find(screen, "board").isDeleted).toBe(true);
    expect(wireOf(screen).isDeleted).toBe(true);
    // The other end stays, and no row of it is touched.
    expect(find(screen, "agent").isDeleted).toBe(false);
    expect(nodesStore.getState().isClosed("board")).toBe(true);
    expect(nodesStore.getState().isClosed("agent")).toBe(false);
  });

  it("leaves an arrow the user drew by hand, which is no wire, as it is", () => {
    const wire = wireOf(screen);
    const drawn = { ...wire, id: "drawn", customData: undefined } as ExcalidrawElement;
    screen = [...screen, drawn];
    removeNodes("w1", ["board"]);
    expect(find(screen, "drawn").isDeleted).toBe(false);
    expect(find(screen, wire.id).isDeleted).toBe(true);
  });

  it("brings the node and its wire back, lists the wire on both ends again, and saves the row", async () => {
    const removal = removeNodes("w1", ["board"])!;
    // What the wire upkeep does once a wire is deleted: it takes the wire off the lists of the live elements bound to it.
    const wireId = wireOf(screen).id;
    screen = screen.map((e) => (e.id === "agent" ? { ...e, boundElements: (e.boundElements ?? []).filter((b) => b.id !== wireId), version: e.version + 1 } : e));
    expect(find(screen, "agent").boundElements?.some((b) => b.id === wireId)).toBe(false);

    expect(removal.restore()).toBe("back");
    expect(find(screen, "board").isDeleted).toBe(false);
    expect(wireOf(screen).isDeleted).toBe(false);
    expect(find(screen, "agent").boundElements?.filter((b) => b.id === wireId)).toHaveLength(1);
    expect(find(screen, "board").boundElements?.filter((b) => b.id === wireId)).toHaveLength(1);
    await vi.waitFor(() => expect(savedNodes()).toEqual(["board"]));
    expect(nodesStore.getState().isClosed("board")).toBe(false);
  });

  it("brings back what is still deleted only: a restore after the user's own undo has nothing to do", () => {
    const removal = removeNodes("w1", ["board"])!;
    expect(removal.restore()).toBe("back");
    const writes = updates.length;
    expect(removal.restore()).toBe("already");
    expect(updates).toHaveLength(writes);
  });

  it("leaves a wire deleted when its other end is gone for good", () => {
    const removal = removeNodes("w1", ["board"])!;
    screen = screen.map((e) => (e.id === "agent" ? { ...e, isDeleted: true } : e));
    expect(removal.restore()).toBe("back");
    expect(find(screen, "board").isDeleted).toBe(false);
    expect(wireOf(screen).isDeleted).toBe(true);
  });

  it("takes several nodes in one write, each once, and skips a node that is not live", () => {
    const removal = removeNodes("w1", ["board", "board", "nowhere", "note"])!;
    expect(removal.ids).toEqual(["board", "note"]);
    expect(updates).toHaveLength(1);
    expect(find(screen, "note").isDeleted).toBe(true);
  });

  it("registers a quick note's id and a board's, for the toasts of their own to skip", () => {
    removeNodes("w1", ["board", "note"]);
    expect([...quietlyRemoved].sort()).toEqual(["board", "note"]);
  });

  it("does nothing, and says so, when no node of the list stands live", () => {
    expect(removeNodes("w1", ["nowhere"])).toBeNull();
    expect(updates).toHaveLength(0);
    expect(nodesStore.getState().isClosed("board")).toBe(false);
  });
});

describe("removeNodes, on a stored canvas", () => {
  beforeEach(() => {
    canvasStore.setState({ api: null });
    nodesStore.setState((s) => ({ nodes: Object.fromEntries(Object.entries(s.nodes).map(([id, record]) => [id, id === "board" ? { ...record, workspaceId: "w2" } : record])) as typeof s.nodes }));
    rememberScene("w2", withWire(), {} as never, {}, []);
  });
  afterEach(() => forgetScene("w2"));

  it("edits the stored scene, and its restore saves the row again, which no canvas does", async () => {
    const removal = removeNodes("w2", ["board"])!;
    const stored = cachedElements("w2")!;
    expect(find(stored, "board").isDeleted).toBe(true);
    expect(wireOf(stored).isDeleted).toBe(true);
    expect(nodesStore.getState().isClosed("board")).toBe(true);
    saved = [];

    expect(removal.restore()).toBe("back");
    expect(find(cachedElements("w2")!, "board").isDeleted).toBe(false);
    expect(wireOf(cachedElements("w2")!).isDeleted).toBe(false);
    await vi.waitFor(() => expect(savedNodes()).toContain("board"));
    expect(nodesStore.getState().isClosed("board")).toBe(false);
  });

  it("brings back the notes that left with an agent off screen, with their rows, which no note watch does there", async () => {
    const host = element("terminal", "host", 0);
    const note = element("note", "gone-note", 800);
    const linked = { ...note, customData: withNoteLink(note.customData, linkFor("host", note, host)) } as ExcalidrawElement;
    await nodesStore.getState().create("host", { workspaceId: "w2", kind: "terminal", payload: { title: "", name: "Robin", agent: "claude", cwd: "C:/code", shell: "default", command: "" } });
    await nodesStore.getState().create("gone-note", { workspaceId: "w2", kind: "note", payload: { text: "ask about the schema" } });
    rememberScene("w2", [host, linked], {} as never, {}, []);
    const removal = removeNodes("w2", ["host"])!;
    // What removeFromStoredScene does next: every note of the agent leaves with it, marked.
    editStoredScene("w2", withNotesLeft(cachedElements("w2")!, new Set(["gone-note"])));
    expect(find(cachedElements("w2")!, "gone-note")).toMatchObject({ isDeleted: true, customData: { leftWithHost: true } });
    saved = [];

    expect(removal.restore()).toBe("back");
    const stored = cachedElements("w2")!;
    expect(find(stored, "host").isDeleted).toBe(false);
    expect(find(stored, "gone-note")).toMatchObject({ isDeleted: false, x: note.x, y: note.y });
    expect(find(stored, "gone-note").customData?.leftWithHost).toBeUndefined();
    await vi.waitFor(() => expect(savedNodes()).toEqual(expect.arrayContaining(["host", "gone-note"])));
  });

  it("says the canvas is not loaded when it was forgotten between the removal and its restore, and does nothing when it never was loaded", () => {
    const removal = removeNodes("w2", ["board"])!;
    forgetScene("w2");
    expect(removal.restore()).toBe("no-canvas");
    expect(removeNodes("w2", ["board"])).toBeNull();
  });
});
