// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { mockIPC } from "@tauri-apps/api/mocks";
import { canvasAgentsStore } from "@/agents/canvasAgents";
import { canvasStore } from "@/canvas/canvasStore";
import { createNodeElement } from "@/canvas/nodeElement";
import { cachedElements, forgetScene } from "@/canvas/sceneCache";
import { nodesStore, type NodeRecord } from "@/store/nodes";
import { workspacesStore, type Workspace } from "@/store/workspaces";
import { chatStore } from "@/engine/chatStore";
import { terminalStatusStore } from "@/store/terminalStatus";
import { uiStore } from "@/store/ui";
import { closeCardsOf, requestCloseChats } from "./closeCards";

vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" },
  newElementWith: (element: object, change: object) => ({ ...element, ...change }),
}));

const card = (id: string) => ({ ...createNodeElement("terminal", { x: 0, y: 0 }), id }) as unknown as ExcalidrawElement;
const payload = (threadId: string) => ({ title: "", name: threadId, agent: "claude", cwd: "C:/api", shell: "default", command: "", engine: { threadId, model: "m" } });
const stored = (ids: string[]) => ({
  elementsJson: JSON.stringify(ids.map(card)),
  appStateJson: null,
  files: [],
  nodes: ids.map((id) => ({ id, kind: "terminal", payloadJson: JSON.stringify(payload(`thread-${id}`)) })),
});

let screen: readonly ExcalidrawElement[];
let unreadable: string | null;
const live = (elements: readonly ExcalidrawElement[] | null | undefined) => (elements ?? []).filter((e) => !e.isDeleted).map((e) => e.id);

beforeEach(() => {
  for (const id of ["w1", "w2", "w3"]) forgetScene(id);
  unreadable = null;
  mockIPC((cmd, args) => {
    if (cmd !== "load_workspace") return undefined;
    const { id } = args as { id: string };
    if (id === unreadable) throw new Error("locked");
    return stored({ w1: ["a", "b"], w2: ["c", "d"], w3: ["e", "f"] }[id] ?? []);
  });
  nodesStore.setState({ nodes: {} });
  workspacesStore.setState({ projectId: "p", activeId: "w1", workspaces: ["w1", "w2", "w3"].map((id) => ({ id, kind: "canvas", name: id }) as unknown as Workspace) });
  screen = ["a", "b"].map(card);
  canvasStore.setState({
    api: {
      getSceneElements: () => screen.filter((e) => !e.isDeleted),
      getSceneElementsIncludingDeleted: () => screen,
      updateScene: ({ elements }: { elements: readonly ExcalidrawElement[] }) => void (screen = elements),
    } as never,
  });
});

it("takes the cards off the canvas on screen and off one never opened, and no other", async () => {
  await closeCardsOf(["thread-a", "thread-c", "thread-without-card"]);
  expect(live(screen)).toEqual(["b"]);
  expect(live(cachedElements("w2"))).toEqual(["d"]);
  // Off screen no canvas closes the row: the card would be drawn again from it, on a chat that is gone.
  expect(nodesStore.getState().isClosed("c")).toBe(true);
});

it("closes the cards it can when one canvas cannot be read", async () => {
  unreadable = "w2";
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  await closeCardsOf(["thread-a", "thread-c"]);
  expect(live(screen)).toEqual(["b"]);
});

describe("Close, pressed in the chats' page", () => {
  beforeEach(() => {
    uiStore.getState().setClosing(null);
    // Of each canvas not read yet, the agents' rows say which chats stand there.
    const row = (id: string, workspaceId: string) => ({ workspaceId, kind: "terminal", payload: payload(`thread-${id}`) }) as unknown as NodeRecord;
    canvasAgentsStore.setState({ byProject: { p: { a: row("a", "w1"), b: row("b", "w1"), e: row("e", "w3"), f: row("f", "w3") } } });
  });

  it("asks as the card's own Close, and takes nothing off before the yes", async () => {
    await requestCloseChats(["thread-a"]);
    expect(uiStore.getState().closing).toEqual({ agents: ["a"], remove: ["a"] });
    expect(live(screen)).toEqual(["a", "b"]);
  });

  it("asks once for several, on whatever canvas, and names the sub-agents left with none of them", async () => {
    await requestCloseChats(["thread-a", "thread-e", "thread-without-card"]);
    nodesStore.getState().update("f", { spawnedBy: "e" });
    uiStore.getState().setClosing(null);
    await requestCloseChats(["thread-a", "thread-e"]);
    expect(uiStore.getState().closing).toEqual({ agents: ["a", "e"], remove: ["a", "e"], children: ["f"] });
    expect(live(cachedElements("w3"))).toEqual(["e", "f"]);
  });

  it("closes at once those never used, as their cards do", async () => {
    await requestCloseChats(["thread-a"]);
    uiStore.getState().setClosing(null);
    chatStore.setState({ links: { a: { state: "gone" }, e: { state: "gone" } } as never });
    await requestCloseChats(["thread-a", "thread-e"]);
    expect(uiStore.getState().closing).toBeNull();
    expect(live(screen)).toEqual(["b"]);
    expect(live(cachedElements("w3"))).toEqual(["f"]);
    chatStore.setState({ links: {} });
  });

  it("reaches a chat in terminal view, and hears nothing but ids", async () => {
    await requestCloseChats(["thread-b"]);
    nodesStore.getState().update("b", { engine: undefined, chatAside: { threadId: "thread-b", model: "m", mode: "auto" } } as never);
    uiStore.getState().setClosing(null);
    terminalStatusStore.getState().set("b", { state: "running" });
    await requestCloseChats(["thread-b", 7, null]);
    expect(uiStore.getState().closing).toMatchObject({ agents: ["b"] });
    uiStore.getState().setClosing(null);
    await requestCloseChats("thread-a");
    expect(uiStore.getState().closing).toBeNull();
    terminalStatusStore.getState().remove("b");
  });
});
