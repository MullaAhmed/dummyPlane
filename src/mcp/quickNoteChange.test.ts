// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { agentChanged } from "@/agents/agentChanges";
import { canvasStore } from "@/canvas/canvasStore";
import { createNodeElement } from "@/canvas/nodeElement";
import { agentNoteOf, seedAgentNote } from "@/nodes/note/agentNote";
import { nodesStore, terminalOf } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import { quickNoteTool } from "./agentTools";

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { NEVER: "NEVER", IMMEDIATELY: "IMMEDIATELY" } }));
vi.mock("@/canvas/arrive", () => ({ revealNode: vi.fn() }));
vi.mock("@/agents/agentChanges", () => ({ agentChanged: vi.fn() }));

let elements: ExcalidrawElement[] = [];
const fakeCanvas = () => {
  canvasStore.setState({
    api: {
      getSceneElementsIncludingDeleted: () => elements,
      getSceneElements: () => elements.filter((e) => !e.isDeleted),
      getAppState: () => ({ activeEmbeddable: null }),
      updateScene: (update: { elements?: readonly ExcalidrawElement[] }) => {
        if (update.elements) elements = [...update.elements];
      },
    } as unknown as ExcalidrawImperativeAPI,
  });
};
const told = () => vi.mocked(agentChanged).mock.calls[vi.mocked(agentChanged).mock.calls.length - 1][0];
const noteText = (id: string) => {
  const record = nodesStore.getState().nodes[id];
  return record?.kind === "note" ? record.payload.text : null;
};
const noteId = () => agentNoteOf(elements.filter((e) => !e.isDeleted), "batman")!;

beforeEach(async () => {
  mockIPC(() => undefined);
  workspacesStore.setState({ activeId: "w1" });
  elements = [{ ...createNodeElement("terminal", { x: 0, y: 0 }), id: "batman", x: 100, y: 50 } as ExcalidrawElement];
  fakeCanvas();
  vi.mocked(agentChanged).mockClear();
  await nodesStore.getState().create("batman", { workspaceId: "w1", kind: "terminal", payload: { title: "Batman", name: "Batman", agent: "claude", cwd: "C:/code", shell: "default", command: "" } });
});

afterEach(() => {
  clearMocks();
  canvasStore.setState({ api: null });
});

describe("quick_note tells the user (audit 3 F-56)", () => {
  it("once for a note made, with an Undo that takes it away while it reads what the agent wrote", async () => {
    await quickNoteTool("batman", { text: "Fix login redirect" });
    expect(agentChanged).toHaveBeenCalledTimes(1);
    expect(told()).toMatchObject({ agentId: "batman", workspaceId: "w1", text: { who: "Batman", what: "Quick note", did: "wrote it" } });
    const id = noteId();
    expect(told().nodeId).toBe(id);
    expect(await told().undo?.()).toEqual({ done: true });
    expect(agentNoteOf(elements.filter((e) => !e.isDeleted), "batman")).toBeNull();
  });

  it("once for a note rewritten, with an Undo that puts back what it said", async () => {
    await quickNoteTool("batman", { text: "Fix login redirect" });
    const id = noteId();
    await quickNoteTool("batman", { text: "Run the tests" });
    expect(told()).toMatchObject({ text: { who: "Batman", what: "Quick note", did: "updated it" }, nodeId: id });
    expect(noteText(id)).toBe("Run the tests");
    expect(await told().undo?.()).toEqual({ done: true });
    expect(noteText(id)).toBe("Fix login redirect");
  });

  it("leaves a note the user rewrote since as it is, and says why", async () => {
    await quickNoteTool("batman", { text: "Fix login redirect" });
    const id = noteId();
    nodesStore.getState().update(id, { text: "My own words" });
    expect(await told().undo?.()).toMatchObject({ done: false });
    expect(noteText(id)).toBe("My own words");
  });

  it("says nothing when nothing was written: a refused text, a sub-agent", async () => {
    await quickNoteTool("batman", { text: "Read the whole auth module first" });
    await quickNoteTool("batman", { text: "  " });
    expect(agentChanged).not.toHaveBeenCalled();
  });
});

describe("quick_note after the note seeded from the first prompt", () => {
  it("makes the note the agent's own: told and undone as a note made, the agent told it wrote one", async () => {
    await seedAgentNote("batman", "Fix the login redirect");
    const id = noteId();
    expect(agentChanged).not.toHaveBeenCalled();
    expect(await quickNoteTool("batman", { text: "Fix login redirect" })).toMatchObject({ content: [{ text: "Quick note written beside your terminal." }] });
    expect(noteId()).toBe(id);
    expect(told()).toMatchObject({ text: { who: "Batman", what: "Quick note", did: "wrote it" }, nodeId: id });
    expect(await told().undo?.()).toEqual({ done: true });
    expect(agentNoteOf(elements.filter((e) => !e.isDeleted), "batman")).toBeNull();
  });

  it("rewrites the agent's note as before once its seed was replaced", async () => {
    await seedAgentNote("batman", "Fix the login redirect");
    await quickNoteTool("batman", { text: "Fix login redirect" });
    await quickNoteTool("batman", { text: "Run the tests" });
    expect(told()).toMatchObject({ text: { who: "Batman", what: "Quick note", did: "updated it" } });
    expect(await told().undo?.()).toEqual({ done: true });
    expect(noteText(noteId())).toBe("Fix login redirect");
  });
});

describe("quick_note names the chat", () => {
  const title = () => terminalOf(nodesStore.getState().nodes.batman)?.title;
  it("with its first line, which the seed from the prompt never does", async () => {
    nodesStore.getState().update("batman", { title: "Claude · code" });
    await seedAgentNote("batman", "Why is the login slow");
    expect(title()).toBe("Claude · code");
    await quickNoteTool("batman", { text: "Fix login redirect\nRead the auth code" });
    expect(title()).toBe("Fix login redirect");
    await quickNoteTool("batman", { text: "Run the tests" });
    expect(title()).toBe("Fix login redirect");
  });
});
