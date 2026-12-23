// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { canvasStore } from "@/canvas/canvasStore";
import { createNodeElement } from "@/canvas/nodeElement";
import { agentNoteOf, takeSeed } from "@/nodes/note/agentNote";
import { nodesStore } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import { personSaid } from "@/engine/personSaid";
import { forgetPrompted, installQuickNoteSeed, seedFromPrompt } from "./quickNoteSeed";

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { NEVER: "NEVER", IMMEDIATELY: "IMMEDIATELY" } }));
vi.mock("@/canvas/arrive", () => ({ revealNode: vi.fn() }));

let elements: ExcalidrawElement[] = [];
const IDS = ["batman", "robin", "boss", "judge", "clark"];
const terminal = (id: string, x: number) => ({ ...createNodeElement("terminal", { x: 0, y: 0 }), id, x, y: 0 }) as ExcalidrawElement;
const payload = { title: "Batman", name: "Batman", agent: "claude", cwd: "C:/code", shell: "default", command: "" } as const;
const noteOf = (id: string) => agentNoteOf(elements.filter((e) => !e.isDeleted), id);
const textOf = (id: string) => {
  const record = nodesStore.getState().nodes[noteOf(id) ?? ""];
  return record?.kind === "note" ? record.payload.text : null;
};

beforeEach(async () => {
  mockIPC(() => undefined);
  workspacesStore.setState({ activeId: "w1" });
  elements = IDS.map((id, i) => terminal(id, i * 2000));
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
  const create = (id: string, extra: object = {}) => nodesStore.getState().create(id, { workspaceId: "w1", kind: "terminal", payload: { ...payload, ...extra } });
  await create("batman");
  await create("robin", { spawnedBy: "batman" });
  await create("boss", { role: "manager", fleet: "f1" });
  await create("judge", { decider: true });
  await create("clark", { name: "Clark", engine: { threadId: "t-clark", model: "claude-opus-5-6" } });
});

afterEach(() => {
  for (const id of IDS) {
    forgetPrompted(id);
    takeSeed(id, undefined);
  }
  clearMocks();
  canvasStore.setState({ api: null });
});

describe("the quick note seeded from the user's first prompt", () => {
  it("stands beside a top agent as soon as its first prompt lands", async () => {
    expect(await seedFromPrompt("batman", "fix the login redirect")).toBe(true);
    expect(textOf("batman")).toBe("Fix the login redirect");
  });

  it("stands beside a chat too, from the first message sent from its field (a chat has no hook to report it)", async () => {
    const stop = await installQuickNoteSeed();
    try {
      personSaid("clark", "fix the login redirect");
      await vi.waitFor(() => expect(textOf("clark")).toBe("Fix the login redirect"));
    } finally {
      stop();
    }
  });

  it("is seeded once: a note the user deleted is not written again by the next prompt", async () => {
    await seedFromPrompt("batman", "fix the login redirect");
    const first = noteOf("batman");
    elements = elements.map((e) => (e.id === first ? { ...e, isDeleted: true } : e));
    expect(await seedFromPrompt("batman", "and the logout one")).toBe(false);
    expect(noteOf("batman")).toBeNull();
  });

  it("is seeded again once the terminal's process ended and a new one starts", async () => {
    await seedFromPrompt("batman", "fix the login redirect");
    const first = noteOf("batman");
    elements = elements.map((e) => (e.id === first ? { ...e, isDeleted: true } : e));
    forgetPrompted("batman");
    expect(await seedFromPrompt("batman", "and the logout one")).toBe(true);
    expect(textOf("batman")).toBe("And the logout one");
  });

  it("is seeded by a later prompt when the agent's canvas was not loaded", async () => {
    const shown = canvasStore.getState().api;
    canvasStore.setState({ api: null });
    expect(await seedFromPrompt("batman", "fix the login redirect")).toBe(false);
    canvasStore.setState({ api: shown });
    expect(await seedFromPrompt("batman", "and the logout one")).toBe(true);
    expect(textOf("batman")).toBe("And the logout one");
  });

  it("waits for the user's own prompt past dummyPlane's messages", async () => {
    expect(await seedFromPrompt("batman", "[dummyPlane] Robin reported (done): fixed")).toBe(false);
    expect(await seedFromPrompt("batman", '<pasted_content id="a1">[dummyPlane] Message from Robin: hi</pasted_content>')).toBe(false);
    expect(noteOf("batman")).toBeNull();
    expect(await seedFromPrompt("batman", "review the PR")).toBe(true);
  });

  it("says a prompt with no words is a new task", async () => {
    await seedFromPrompt("batman", "[Image #1]");
    expect(textOf("batman")).toBe("New task");
  });

  it("is never written for a sub-agent, a Manager or a Decider, which keep no note", async () => {
    for (const id of ["robin", "boss", "judge"]) {
      expect(await seedFromPrompt(id, "do the work")).toBe(false);
      expect(noteOf(id)).toBeNull();
    }
  });
});
