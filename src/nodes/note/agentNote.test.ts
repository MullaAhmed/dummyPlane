// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { revealNode } from "@/canvas/arrive";
import { canvasStore } from "@/canvas/canvasStore";
import { createNodeElement, NODE_SIZE } from "@/canvas/nodeElement";
import { nodesStore } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import { entranceStore, forgetEntrances } from "@/canvas/entranceSignal";
import { agentNoteOf, checkAgentNote, seedAgentNote, seedNoteText, sentencesOf, takeSeed, writeAgentNote } from "./agentNote";
import { linkFor, NOTE_GAP, noteLinkOf, withNoteLink } from "./link";

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { NEVER: "NEVER", IMMEDIATELY: "IMMEDIATELY" } }));
vi.mock("@/canvas/arrive", () => ({ revealNode: vi.fn() }));

const { width: W } = NODE_SIZE.terminal;

/** A canvas on screen: Excalidraw's API over a plain array. */
function fakeCanvas(initial: ExcalidrawElement[]) {
  let elements = initial;
  const api = {
    getSceneElementsIncludingDeleted: () => elements,
    getSceneElements: () => elements.filter((e) => !e.isDeleted),
    getAppState: () => ({ activeEmbeddable: null }),
    updateScene: (update: { elements?: readonly ExcalidrawElement[] }) => {
      if (update.elements) elements = [...update.elements];
    },
  };
  canvasStore.setState({ api: api as unknown as ExcalidrawImperativeAPI });
  return { elements: () => elements };
}

function terminal(id: string, x = 0, y = 0): ExcalidrawElement {
  return { ...createNodeElement("terminal", { x: 0, y: 0 }), id, x, y } as ExcalidrawElement;
}

const claude = { title: "Batman", name: "Batman", agent: "claude", cwd: "C:/code", shell: "default", command: "" } as const;
const textOf = (id: string) => {
  const record = nodesStore.getState().nodes[id];
  return record?.kind === "note" ? record.payload.text : null;
};
const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));

beforeEach(async () => {
  mockIPC(() => undefined);
  workspacesStore.setState({ activeId: "w1" });
  await nodesStore.getState().create("batman", { workspaceId: "w1", kind: "terminal", payload: { ...claude } });
});

afterEach(() => {
  vi.clearAllMocks();
  clearMocks();
  canvasStore.setState({ api: null });
  document.body.innerHTML = "";
});

describe("checkAgentNote", () => {
  it("takes short sentences, one per line, its lines trimmed and the blank ones dropped", () => {
    expect(checkAgentNote("  Fix login redirect \n\n- Read the auth code\nPatch the guard. Run tests.")).toEqual({
      text: "Fix login redirect\n- Read the auth code\nPatch the guard. Run tests.",
    });
  });

  it("names each sentence of five words or more", () => {
    expect(checkAgentNote("Fix the login redirect bug now\nDone. Then we write all the tests")).toEqual({
      error: "words",
      sentences: ["Fix the login redirect bug now", "Then we write all the tests"],
    });
  });

  it("counts words, not dashes or arrows, and cuts a line after its punctuation, not inside a version", () => {
    expect(sentencesOf("Task: Fix login redirect bug\nBump v0.5.0 → v0.6.0")).toEqual(["Task:", "Fix login redirect bug", "Bump v0.5.0 → v0.6.0"]);
    expect(checkAgentNote("Task: Fix login redirect bug\n- Bump → v0.6.0 - now")).toHaveProperty("text");
  });

  it("refuses an empty note, too many lines or too long a text", () => {
    expect(checkAgentNote("  \n ")).toEqual({ error: "empty" });
    expect(checkAgentNote(undefined)).toEqual({ error: "empty" });
    expect(checkAgentNote(Array.from({ length: 7 }, (_, i) => `Line ${i}`).join("\n"))).toEqual({ error: "lines" });
    expect(checkAgentNote("Supercalifragilistic ".repeat(20))).toEqual({ error: "chars" });
  });
});

describe("writeAgentNote", () => {
  it("adds the agent's note right of its terminal, written, neither brought into view nor given the keyboard", async () => {
    const canvas = fakeCanvas([terminal("batman", 100, 50)]);
    const field = document.createElement("textarea");
    document.body.append(field);
    expect(await writeAgentNote("batman", "Fix login redirect")).toBe("created");
    const id = agentNoteOf(canvas.elements(), "batman")!;
    const note = canvas.elements().find((e) => e.id === id)!;
    expect(textOf(id)).toBe("Fix login redirect");
    expect({ x: note.x, y: note.y }).toEqual({ x: 100 + W + NOTE_GAP, y: 50 });
    expect(noteLinkOf(note)?.of).toBe("batman");
    await frame();
    expect(revealNode).not.toHaveBeenCalled();
    expect(document.activeElement).not.toBe(field);
  });

  it("signals the entrance of a note it creates, not of one it rewrites", async () => {
    fakeCanvas([terminal("batman")]);
    forgetEntrances();
    expect(await writeAgentNote("batman", "Fix login redirect")).toBe("created");
    const first = Object.keys(entranceStore.getState().entering);
    expect(first).toHaveLength(1);
    forgetEntrances();
    expect(await writeAgentNote("batman", "Fixed it")).toBe("updated");
    expect(entranceStore.getState().entering).toEqual({});
  });

  it("replaces its own note's text on the next call, the user's notes untouched", async () => {
    const host = terminal("batman");
    const mine = { ...createNodeElement("note", { x: 0, y: 0 }), id: "mine", x: W + NOTE_GAP, y: 0 } as ExcalidrawElement;
    const canvas = fakeCanvas([host, { ...mine, customData: withNoteLink(mine.customData, linkFor("batman", mine, host)) } as ExcalidrawElement]);
    await nodesStore.getState().create("mine", { workspaceId: "w1", kind: "note", payload: { text: "Call the bank" } });
    expect(await writeAgentNote("batman", "Fix login redirect")).toBe("created");
    expect(await writeAgentNote("batman", "Fixed login redirect\nTests pass")).toBe("updated");
    const id = agentNoteOf(canvas.elements(), "batman")!;
    expect(id).not.toBe("mine");
    expect(textOf(id)).toBe("Fixed login redirect\nTests pass");
    expect(textOf("mine")).toBe("Call the bank");
    expect(canvas.elements().filter((e) => !e.isDeleted && e.id !== "batman")).toHaveLength(2);
  });

  it("adds one note for two calls of one turn", async () => {
    const canvas = fakeCanvas([terminal("batman")]);
    await Promise.all([writeAgentNote("batman", "Plan the work"), writeAgentNote("batman", "Read the code")]);
    const notes = canvas.elements().filter((e) => e.id !== "batman");
    expect(notes).toHaveLength(1);
    expect(textOf(notes[0].id)).toBe("Read the code");
  });

  it("writes it anew once the user deleted it", async () => {
    const canvas = fakeCanvas([terminal("batman")]);
    await writeAgentNote("batman", "Plan the work");
    const first = agentNoteOf(canvas.elements(), "batman")!;
    canvasStore.getState().api!.updateScene({ elements: canvas.elements().map((e) => (e.id === first ? { ...e, isDeleted: true } : e)) });
    expect(await writeAgentNote("batman", "Read the code")).toBe("created");
    expect(agentNoteOf(canvas.elements(), "batman")).not.toBe(first);
  });

  it("writes nothing, and makes no row, for a terminal on no loaded canvas", async () => {
    fakeCanvas([]);
    const before = Object.keys(nodesStore.getState().nodes).length;
    expect(await writeAgentNote("batman", "Plan the work")).toBeNull();
    expect(Object.keys(nodesStore.getState().nodes)).toHaveLength(before);
  });
});

describe("seedNoteText", () => {
  it("quotes the prompt's first words, its first letter raised, and marks a cut", () => {
    expect(seedNoteText("fix the login redirect")).toBe("Fix the login redirect");
    expect(seedNoteText("another bug the note should show up right after the 1st message")).toBe("Another bug the note should show…");
    expect(seedNoteText("  is all\nthe local stuff on local main")).toBe("Is all the local stuff on…");
    expect(seedNoteText("ok. ship it")).toBe("Ok. ship it");
  });

  it("stops before forty characters, and cuts a first word longer than that", () => {
    expect(seedNoteText("internationalization localization accessibility")).toBe("Internationalization localization…");
    expect(seedNoteText("d:\\Projects\\example\\example-project\\backend\\app\\routes.py is broken")).toHaveLength(40);
  });

  it("leaves out pasted images and markup, names a link by its site", () => {
    expect(seedNoteText("[Image #1] this ui is wrong")).toBe("This ui is wrong");
    expect(seedNoteText('<pasted_content id="7f2e">Plan the release</pasted_content>')).toBe("Plan the release");
    expect(seedNoteText("https://github.com/example/example-frontend/pull/982 review")).toBe("github.com review");
    expect(seedNoteText("look at https://www.example.org/a?b=c")).toBe("Look at example.org");
  });

  it("is null when no word is left", () => {
    expect(seedNoteText("")).toBeNull();
    expect(seedNoteText("[Image #1] [Image #2] -> ...")).toBeNull();
  });
});

describe("seedAgentNote", () => {
  it("writes the agent's note when it has none, marked as the agent's, and seen arriving", async () => {
    const canvas = fakeCanvas([terminal("batman", 100, 50)]);
    forgetEntrances();
    expect(await seedAgentNote("batman", "Fix the login redirect")).toBe("written");
    const id = agentNoteOf(canvas.elements(), "batman")!;
    expect(textOf(id)).toBe("Fix the login redirect");
    expect(Object.keys(entranceStore.getState().entering)).toEqual([id]);
    expect(revealNode).not.toHaveBeenCalled();
    takeSeed("batman", undefined);
  });

  it("leaves a note the agent already has, as a resumed agent's", async () => {
    const canvas = fakeCanvas([terminal("batman")]);
    await writeAgentNote("batman", "Review the PR");
    expect(await seedAgentNote("batman", "Look again")).toBe("hasNote");
    expect(textOf(agentNoteOf(canvas.elements(), "batman")!)).toBe("Review the PR");
    expect(takeSeed("batman", "Review the PR")).toBe(false);
  });

  it("is replaced, never doubled, by a quick_note that comes at once", async () => {
    const canvas = fakeCanvas([terminal("batman")]);
    const [seeded, written] = await Promise.all([seedAgentNote("batman", "Fix the login redirect"), writeAgentNote("batman", "Fix login redirect")]);
    expect([seeded, written]).toEqual(["written", "updated"]);
    const notes = canvas.elements().filter((e) => e.id !== "batman");
    expect(notes).toHaveLength(1);
    expect(textOf(notes[0].id)).toBe("Fix login redirect");
    takeSeed("batman", undefined);
  });

  it("writes nothing for a terminal on no loaded canvas", async () => {
    fakeCanvas([]);
    expect(await seedAgentNote("batman", "Fix the login redirect")).toBe("noCanvas");
  });
});

describe("takeSeed", () => {
  it("says the note still shows its seed once, and forgets it", async () => {
    fakeCanvas([terminal("batman")]);
    await seedAgentNote("batman", "Fix the login redirect");
    expect(takeSeed("batman", "Fix the login redirect")).toBe(true);
    expect(takeSeed("batman", "Fix the login redirect")).toBe(false);
  });

  it("says no once the user rewrote the seed", async () => {
    fakeCanvas([terminal("batman")]);
    await seedAgentNote("batman", "Fix the login redirect");
    expect(takeSeed("batman", "My own words")).toBe(false);
  });
});
