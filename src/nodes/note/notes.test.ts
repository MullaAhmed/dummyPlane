// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { toast } from "sonner";
import { quietlyRemoved, removeNodes } from "@/agents/nodeRemoval";
import { canvasStore } from "@/canvas/canvasStore";
import { createNodeElement, NODE_SIZE } from "@/canvas/nodeElement";
import { nodesStore } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import { linkFor, noteLinkOf, NOTE_GAP, withNoteLink } from "./link";
import { addNote, createNoteWatch, deleteNote, focusNote, noteBackBeside, noteText, onNodesGone } from "./notes";
import { revealNode } from "@/canvas/arrive";

const last = <T,>(items: readonly T[]): T | undefined => items[items.length - 1];

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { NEVER: "NEVER", IMMEDIATELY: "IMMEDIATELY" } }));
vi.mock("@/canvas/arrive", () => ({ revealNode: vi.fn() }));
vi.mock("sonner", () => { const toast = vi.fn(); return { toast: Object.assign(toast, { error: vi.fn(), success: toast }) }; });

const { width: W } = NODE_SIZE.terminal;

/** A canvas on screen: Excalidraw's API over a plain array, its updates kept. */
function fakeCanvas(initial: ExcalidrawElement[]) {
  let elements = initial;
  let appState: Record<string, unknown> = { selectedElementsAreBeingDragged: false, isResizing: false, isRotating: false, activeEmbeddable: null };
  const updates: { elements?: readonly ExcalidrawElement[]; appState?: Record<string, unknown>; captureUpdate?: string }[] = [];
  const api = {
    getSceneElementsIncludingDeleted: () => elements,
    getSceneElements: () => elements.filter((e) => !e.isDeleted),
    getAppState: () => appState,
    updateScene: (update: (typeof updates)[number]) => {
      updates.push(update);
      if (update.elements) elements = [...update.elements];
      if (update.appState) appState = { ...appState, ...update.appState };
    },
  };
  canvasStore.setState({ api: api as unknown as ExcalidrawImperativeAPI });
  return {
    updates,
    elements: () => elements,
    set: (next: ExcalidrawElement[]) => (elements = next),
    setAppState: (fields: Record<string, unknown>) => (appState = { ...appState, ...fields }),
  };
}

function terminal(id: string, x = 0, y = 0): ExcalidrawElement {
  return { ...createNodeElement("terminal", { x: 0, y: 0 }), id, x, y } as ExcalidrawElement;
}

function noteBeside(id: string, host: ExcalidrawElement, x: number, y: number, fields: Partial<ExcalidrawElement> = {}): ExcalidrawElement {
  const note = { ...createNodeElement("note", { x: 0, y: 0 }), id, x, y, ...fields } as ExcalidrawElement;
  return { ...note, customData: withNoteLink(note.customData, linkFor(host.id, note, host)) } as ExcalidrawElement;
}

const idle = { selectedElementsAreBeingDragged: false, isResizing: false, isRotating: false };
const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
const claude = { title: "Batman", name: "Batman", agent: "claude", cwd: "C:/code", shell: "default", command: "" } as const;

beforeEach(async () => {
  mockIPC(() => undefined);
  workspacesStore.setState({ activeId: "w1" });
  await nodesStore.getState().create("batman", { workspaceId: "w1", kind: "terminal", payload: { ...claude } });
});

afterEach(() => {
  quietlyRemoved.clear();
  vi.clearAllMocks();
  clearMocks();
  canvasStore.setState({ api: null });
  document.body.innerHTML = "";
});

describe("addNote", () => {
  it("puts an empty note right of its terminal, in one undo step, saved, and in view", async () => {
    const canvas = fakeCanvas([terminal("batman", 100, 50)]);
    const id = (await addNote("batman"))!;
    const note = canvas.elements().find((e) => e.id === id)!;
    expect(nodesStore.getState().nodes[id]).toEqual({ workspaceId: "w1", kind: "note", payload: { text: "" } });
    expect({ x: note.x, y: note.y, link: note.link }).toEqual({ x: 100 + W + NOTE_GAP, y: 50, link: `dummyplane://note/${id}` });
    expect(noteLinkOf(note)).toEqual({ of: "batman", x: "right", dx: NOTE_GAP, y: "top", dy: 0 });
    expect(last(canvas.updates)?.captureUpdate).toBe("IMMEDIATELY");
    expect(revealNode).toHaveBeenCalledWith(id);
  });

  it("stacks a second note under the first", async () => {
    const canvas = fakeCanvas([terminal("batman")]);
    const first = (await addNote("batman"))!;
    const second = (await addNote("batman"))!;
    const at = (id: string) => canvas.elements().find((e) => e.id === id)!;
    expect(at(second).x).toBe(at(first).x);
    expect(at(second).y).toBe(at(first).y + NODE_SIZE.note.height + NOTE_GAP);
  });

  it("gives the note's text the keyboard once it mounts, the note activated", async () => {
    const canvas = fakeCanvas([terminal("batman")]);
    const id = (await addNote("batman"))!;
    await frame();
    // Mounted a few frames later, as Excalidraw shows it.
    const card = document.createElement("div");
    card.dataset.note = id;
    const field = document.createElement("textarea");
    card.append(field);
    document.body.append(card);
    await frame();
    await frame();
    expect(document.activeElement).toBe(field);
    expect(last(canvas.updates)?.appState?.activeEmbeddable).toMatchObject({ element: { id }, state: "active" });
  });

  it("beside an agent with sub-agents, takes its place right of it and lays the tree out again around it", async () => {
    await nodesStore.getState().create("robin", { workspaceId: "w1", kind: "terminal", payload: { ...claude, name: "Robin", spawnedBy: "batman" } });
    const canvas = fakeCanvas([terminal("batman"), terminal("robin", W + 96, 0)]);
    const id = (await addNote("batman"))!;
    const at = (nodeId: string) => canvas.elements().find((e) => e.id === nodeId)!;
    expect({ x: at(id).x, y: at(id).y }).toEqual({ x: W + NOTE_GAP, y: 0 });
    // The sub-agent's column moved past the note.
    expect(at("robin").x).toBeGreaterThanOrEqual(at(id).x + NODE_SIZE.note.width);
    expect(at("robin").y).toBe(0);
  });

  it("adds nothing beside a node that cannot have notes, or a terminal not on the canvas", async () => {
    await nodesStore.getState().create("board", { workspaceId: "w1", kind: "kanban", payload: { columns: [], cards: {} } });
    fakeCanvas([]);
    expect(await addNote("board")).toBeNull();
    expect(await addNote("batman")).toBeNull();
  });
});

it("focusNote keeps offering the keyboard while something else takes it back (a menu's focus trap)", async () => {
  fakeCanvas([{ ...createNodeElement("note", { x: 0, y: 0 }), id: "n1" } as ExcalidrawElement]);
  const card = document.createElement("div");
  card.dataset.note = "n1";
  const field = document.createElement("textarea");
  card.append(field);
  const trap = document.createElement("button");
  document.body.append(card, trap);
  let steals = 2;
  field.addEventListener("focus", () => {
    if (steals-- > 0) trap.focus();
  });
  focusNote("n1");
  for (let i = 0; i < 4; i++) await frame();
  expect(document.activeElement).toBe(field);
});

describe("noteBackBeside", () => {
  it("brings a note back beside its terminal in one undo step, still active, and changes nothing once the terminal is gone", async () => {
    await nodesStore.getState().create("n1", { workspaceId: "w1", kind: "note", payload: { text: "x" } });
    const host = terminal("batman");
    const far = noteBeside("n1", host, 3000, 1500);
    const canvas = fakeCanvas([host, far]);
    canvas.setAppState({ activeEmbeddable: { element: far, state: "active" } });
    noteBackBeside("n1");
    const note = canvas.elements()[1];
    expect({ x: note.x, y: note.y }).toEqual({ x: W + NOTE_GAP, y: 0 });
    expect(canvas.updates).toHaveLength(1);
    expect(canvas.updates[0].captureUpdate).toBe("IMMEDIATELY");
    expect((canvas.updates[0].appState?.activeEmbeddable as { element: unknown }).element).toBe(note);
    canvas.set([{ ...host, isDeleted: true } as ExcalidrawElement, note]);
    noteBackBeside("n1");
    expect(canvas.updates).toHaveLength(1);
  });
});

describe("deleting, and closing a terminal", () => {
  it("deletes a note in one undo step, its removal allowed", () => {
    const host = terminal("batman");
    const canvas = fakeCanvas([host, noteBeside("n1", host, W + NOTE_GAP, 0)]);
    deleteNote("n1");
    expect(canvas.elements().find((e) => e.id === "n1")?.isDeleted).toBe(true);
    expect(last(canvas.updates)?.captureUpdate).toBe("IMMEDIATELY");
  });

  it("gives the canvas the keyboard as a note's ✕ goes with it, so that Ctrl+Z is heard", () => {
    const host = terminal("batman");
    fakeCanvas([host, noteBeside("n1", host, W + NOTE_GAP, 0)]);
    const container = document.body.appendChild(document.createElement("div"));
    container.className = "excalidraw-container";
    container.tabIndex = 0;
    const button = document.body.appendChild(document.createElement("button"));
    button.focus();
    deleteNote("n1");
    expect(document.activeElement).toBe(container);
    container.remove();
    button.remove();
  });

  it("offers a deleted board back, and says nothing of one an agent's tool deleted", async () => {
    await nodesStore.getState().create("b1", { workspaceId: "w1", kind: "kanban", payload: { title: "Sprint", columns: [] } as never });
    const board = { ...createNodeElement("kanban", { x: 0, y: 0 }), id: "b1", isDeleted: true } as ExcalidrawElement;
    const canvas = fakeCanvas([board]);
    onNodesGone("w1", ["b1"]);
    const [text, options] = vi.mocked(toast).mock.calls[0] as [string, { action: { label: string; onClick: () => void } }];
    expect([text, options.action.label]).toEqual(["Board deleted", "Undo"]);
    options.action.onClick();
    expect(canvas.elements()[0].isDeleted).toBe(false);
    vi.mocked(toast).mockClear();
    removeNodes("w1", ["b1"]);
    onNodesGone("w1", ["b1"]);
    expect(toast).not.toHaveBeenCalled();
  });

  it("offers a deleted note with text back: Undo puts it where it was", async () => {
    const host = terminal("batman");
    await nodesStore.getState().create("n1", { workspaceId: "w1", kind: "note", payload: { text: "ask about the schema" } });
    await nodesStore.getState().create("n2", { workspaceId: "w1", kind: "note", payload: { text: "" } });
    const canvas = fakeCanvas([host, noteBeside("n1", host, W + NOTE_GAP, 0, { isDeleted: true }), noteBeside("n2", host, W + NOTE_GAP, 216, { isDeleted: true })]);
    onNodesGone("w1", ["n1", "n2"]);
    // The empty one goes without a word.
    expect(toast).toHaveBeenCalledOnce();
    const [text, options] = vi.mocked(toast).mock.calls[0] as [string, { action: { label: string; onClick: () => void } }];
    expect([text, options.action.label]).toEqual(["Note deleted", "Undo"]);
    options.action.onClick();
    expect(canvas.elements().find((e) => e.id === "n1")).toMatchObject({ isDeleted: false, x: W + NOTE_GAP, y: 0 });
    expect(canvas.elements().find((e) => e.id === "n2")?.isDeleted).toBe(true);
  });

  it("shows no toast for a note an agent's tool took off (its Undo is the agent's), once; the ✕ of the same note later still does", async () => {
    const host = terminal("batman");
    await nodesStore.getState().create("n1", { workspaceId: "w1", kind: "note", payload: { text: "ask about the schema" } });
    fakeCanvas([host, noteBeside("n1", host, W + NOTE_GAP, 0)]);
    const removal = removeNodes("w1", ["n1"])!;
    expect(quietlyRemoved.has("n1")).toBe(true);
    onNodesGone("w1", ["n1"]);
    expect(toast).not.toHaveBeenCalled();
    // The id was used: it does not wait for a later removal.
    expect(quietlyRemoved.has("n1")).toBe(false);
    removal.restore();
    deleteNote("n1");
    onNodesGone("w1", ["n1"]);
    expect(toast).toHaveBeenCalledOnce();
    expect(vi.mocked(toast).mock.calls[0][0]).toBe("Note deleted");
  });

  it("forgets a quiet removal that was undone before the canvas told of it, so the user's own delete is told", async () => {
    const host = terminal("batman");
    await nodesStore.getState().create("n1", { workspaceId: "w1", kind: "note", payload: { text: "ask about the schema" } });
    fakeCanvas([host, noteBeside("n1", host, W + NOTE_GAP, 0)]);
    removeNodes("w1", ["n1"])!.restore();
    expect(quietlyRemoved.has("n1")).toBe(false);
    deleteNote("n1");
    onNodesGone("w1", ["n1"]);
    expect(toast).toHaveBeenCalledOnce();
  });

  it("takes every note of a closed terminal with it, written or empty, the agent's own too, outside the undo history, with no toast", async () => {
    const host = terminal("batman");
    await nodesStore.getState().create("n1", { workspaceId: "w1", kind: "note", payload: { text: "" } });
    await nodesStore.getState().create("n2", { workspaceId: "w1", kind: "note", payload: { text: "ask about the schema" } });
    await nodesStore.getState().create("n3", { workspaceId: "w1", kind: "note", payload: { text: "Fix login\nRead the guard" } });
    const own = noteBeside("n3", host, W + NOTE_GAP, 432);
    const canvas = fakeCanvas([
      { ...host, isDeleted: true },
      noteBeside("n1", host, W + NOTE_GAP, 0),
      noteBeside("n2", host, W + NOTE_GAP, 216),
      { ...own, customData: { ...own.customData, agentNote: true } } as ExcalidrawElement,
      noteBeside("other", terminal("cyborg"), 5000, 0),
    ]);
    onNodesGone("w1", ["batman"]);
    expect(toast).not.toHaveBeenCalled();
    await frame();
    const byId = (id: string) => canvas.elements().find((e) => e.id === id)!;
    expect(["n1", "n2", "n3", "other"].map((id) => byId(id).isDeleted)).toEqual([true, true, true, false]);
    // Marked as gone with their host, and out of the undo history: an undo of the close brings the terminal back, and them with it.
    expect(["n1", "n2", "n3"].map((id) => byId(id).customData?.leftWithHost)).toEqual([true, true, true]);
    expect(last(canvas.updates)?.captureUpdate).toBe("NEVER");
    // Their text waits in the records, their rows closed.
    expect(noteText("n2")).toBe("ask about the schema");
    expect(["n1", "n2", "n3"].map((id) => nodesStore.getState().isClosed(id))).toEqual([true, true, true]);
    // The canvas tells of the notes' own removal on its next change: no toast, written or not, for notes that left with their host.
    onNodesGone("w1", ["n1", "n2", "n3"]);
    expect(toast).not.toHaveBeenCalled();
  });

  it("takes the notes of a closed Fleet with it, and brings them back with it", async () => {
    await nodesStore.getState().create("chef", { workspaceId: "w1", kind: "fleet", payload: { name: "Chef" } });
    await nodesStore.getState().create("n1", { workspaceId: "w1", kind: "note", payload: { text: "ship on Friday" } });
    const fleet = { ...createNodeElement("fleet", { x: 0, y: 0 }), id: "chef" } as ExcalidrawElement;
    const canvas = fakeCanvas([{ ...fleet, isDeleted: true }, noteBeside("n1", fleet, fleet.x + fleet.width + NOTE_GAP, fleet.y)]);
    const watch = createNoteWatch();
    onNodesGone("w1", ["chef"]);
    await frame();
    expect(canvas.elements().find((e) => e.id === "n1")).toMatchObject({ isDeleted: true, customData: { leftWithHost: true } });
    expect(toast).not.toHaveBeenCalled();
    canvas.set(canvas.elements().map((e) => (e.id === "chef" ? { ...e, isDeleted: false, version: e.version + 1 } : e)));
    watch(canvas.elements(), idle, 5);
    await frame();
    expect(canvas.elements().find((e) => e.id === "n1")).toMatchObject({ isDeleted: false, x: fleet.x + fleet.width + NOTE_GAP });
    expect(noteText("n1")).toBe("ship on Friday");
  });

  it("shows no toast for a written note deleted in the very step that closed its host", async () => {
    const host = terminal("batman");
    await nodesStore.getState().create("n2", { workspaceId: "w1", kind: "note", payload: { text: "ask about the schema" } });
    fakeCanvas([{ ...host, isDeleted: true }, noteBeside("n2", host, W + NOTE_GAP, 216, { isDeleted: true })]);
    onNodesGone("w1", ["batman", "n2"]);
    expect(toast).not.toHaveBeenCalled();
  });

  it("brings the terminal and its notes back with one undo, once each, text intact and saved again, and again after a redo", async () => {
    const saved: unknown[] = [];
    mockIPC((cmd, args) => {
      if (cmd === "save_node") saved.push((args as { id: unknown }).id);
      return undefined;
    });
    const host = terminal("batman", 100, 50);
    await nodesStore.getState().create("n1", { workspaceId: "w1", kind: "note", payload: { text: "ask about the schema" } });
    await nodesStore.getState().create("n2", { workspaceId: "w1", kind: "note", payload: { text: "" } });
    const canvas = fakeCanvas([host, noteBeside("n1", host, 100 + W + NOTE_GAP, 50), noteBeside("n2", host, 100 + W + NOTE_GAP, 266)]);
    const watch = createNoteWatch();
    let version = 1;
    const look = async () => {
      watch(canvas.elements(), idle, ++version);
      await frame();
    };
    const hostIs = (isDeleted: boolean) => canvas.set(canvas.elements().map((e) => (e.id === "batman" ? { ...e, isDeleted, version: e.version + 1 } : e)));
    const notes = () => canvas.elements().filter((e) => e.id === "n1" || e.id === "n2");
    await look();
    saved.length = 0;

    for (const round of [1, 2]) {
      // Close, as Excalidraw's delete or the header's Close does (one undo step), then the notes go with it.
      hostIs(true);
      onNodesGone("w1", ["batman"]);
      await frame();
      await look();
      expect(notes().map((e) => e.isDeleted)).toEqual([true, true]);
      const updates = canvas.updates.length;
      // Ctrl+Z: Excalidraw brings the terminal back, and nothing else.
      hostIs(false);
      await look();
      expect(canvas.updates.length).toBe(updates + 1);
      expect(last(canvas.updates)?.captureUpdate).toBe("NEVER");
      // Each note once, where it stood, its mark gone, its text in its record, its row saved again.
      expect(canvas.elements().filter((e) => e.id === "n1")).toHaveLength(1);
      expect(canvas.elements().filter((e) => e.id === "n2")).toHaveLength(1);
      expect(notes().map((e) => [e.isDeleted, e.x, e.y, e.customData?.leftWithHost])).toEqual([
        [false, 100 + W + NOTE_GAP, 50, undefined],
        [false, 100 + W + NOTE_GAP, 266, undefined],
      ]);
      expect(noteText("n1")).toBe("ask about the schema");
      expect(saved.filter((id) => id === "n1")).toHaveLength(round);
      expect(nodesStore.getState().isClosed("n1")).toBe(false);
      // The same scene looked at again changes nothing: they came back once.
      const settled = canvas.updates.length;
      await look();
      expect(canvas.updates.length).toBe(settled);
      // The undo of the close was one step; the round after it is the redo of that close.
    }
  });

  it("does not bring back a note the user deleted on its own, whatever happens to its host after", async () => {
    const host = terminal("batman");
    await nodesStore.getState().create("n1", { workspaceId: "w1", kind: "note", payload: { text: "ask about the schema" } });
    await nodesStore.getState().create("n2", { workspaceId: "w1", kind: "note", payload: { text: "keep me" } });
    const canvas = fakeCanvas([host, noteBeside("n1", host, W + NOTE_GAP, 0), noteBeside("n2", host, W + NOTE_GAP, 216)]);
    const watch = createNoteWatch();
    deleteNote("n1");
    // Its own toast offers it back, as before.
    onNodesGone("w1", ["n1"]);
    expect(toast).toHaveBeenCalledOnce();
    canvas.set(canvas.elements().map((e) => (e.id === "batman" ? { ...e, isDeleted: true } : e)));
    onNodesGone("w1", ["batman"]);
    await frame();
    // Gone before the close: not named by it, never marked.
    expect(canvas.elements().find((e) => e.id === "n1")?.customData?.leftWithHost).toBeUndefined();
    expect(canvas.elements().find((e) => e.id === "n2")?.customData?.leftWithHost).toBe(true);
    canvas.set(canvas.elements().map((e) => (e.id === "batman" ? { ...e, isDeleted: false, version: e.version + 1 } : e)));
    watch(canvas.elements(), idle, 10);
    await frame();
    expect(canvas.elements().map((e) => [e.id, e.isDeleted])).toEqual([["batman", false], ["n1", true], ["n2", false]]);
  });

  it("keeps the notes of an agent that only stopped: it stands on the canvas, so nothing leaves", async () => {
    const host = terminal("batman");
    await nodesStore.getState().create("n1", { workspaceId: "w1", kind: "note", payload: { text: "ask about the schema" } });
    const canvas = fakeCanvas([host, noteBeside("n1", host, W + NOTE_GAP, 0)]);
    const watch = createNoteWatch();
    watch(canvas.elements(), idle, 1);
    // Its process ended (stopped, finished): its terminal is no node removed.
    nodesStore.getState().update("batman", { stoppedFinished: true });
    onNodesGone("w1", []);
    watch(canvas.elements(), idle, 2);
    await frame();
    expect(canvas.updates).toEqual([]);
    expect(canvas.elements().find((e) => e.id === "n1")?.isDeleted).toBe(false);
    // A close that an undo undid before the frame came keeps the notes too.
    onNodesGone("w1", ["batman"]);
    await frame();
    expect(canvas.updates).toEqual([]);
  });
});

describe("the follow watch", () => {
  it("takes the notes along once the terminal's drag ends, outside the undo history", async () => {
    const host = terminal("batman");
    const note = noteBeside("n1", host, W + NOTE_GAP, 0);
    const canvas = fakeCanvas([host, note]);
    const watch = createNoteWatch();
    watch(canvas.elements(), idle, 1);
    // Dragged: nothing moves under the pointer.
    canvas.set([{ ...host, x: 300, y: 100, version: 2 }, note]);
    watch(canvas.elements(), { ...idle, selectedElementsAreBeingDragged: true }, 2);
    await frame();
    expect(canvas.updates).toEqual([]);
    // Dropped: the note joins it.
    watch(canvas.elements(), idle, 2);
    await frame();
    expect(canvas.elements().find((e) => e.id === "n1")).toMatchObject({ x: 300 + W + NOTE_GAP, y: 100 });
    expect(last(canvas.updates)?.captureUpdate).toBe("NEVER");
  });

  it("keeps a note where the user dropped it, and follows the terminal from there", async () => {
    const host = terminal("batman");
    const note = noteBeside("n1", host, W + NOTE_GAP, 0);
    const canvas = fakeCanvas([host, note]);
    const watch = createNoteWatch();
    watch(canvas.elements(), idle, 1);
    canvas.set([host, { ...note, x: W + 100, y: 300, version: 2 }]);
    watch(canvas.elements(), idle, 2);
    await frame();
    expect(noteLinkOf(canvas.elements()[1])).toEqual({ of: "batman", x: "right", dx: 100, y: "top", dy: 300, byHand: true });
    canvas.set([{ ...canvas.elements()[0], x: 1000, version: 3 }, canvas.elements()[1]]);
    watch(canvas.elements(), idle, 4);
    await frame();
    expect(canvas.elements()[1]).toMatchObject({ x: 1000 + W + 100, y: 300 });
  });

  it("keeps a note being typed in active as it moves", async () => {
    const host = terminal("batman");
    const note = noteBeside("n1", host, W + NOTE_GAP, 0);
    const canvas = fakeCanvas([host, note]);
    canvas.setAppState({ activeEmbeddable: { element: note, state: "active" } });
    const watch = createNoteWatch();
    watch(canvas.elements(), idle, 1);
    canvas.set([{ ...host, x: 50, version: 2 }, note]);
    watch(canvas.elements(), idle, 2);
    await frame();
    const moved = canvas.elements()[1];
    expect(last(canvas.updates)?.appState?.activeEmbeddable).toEqual({ element: moved, state: "active" });
  });
});
