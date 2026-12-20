// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { mockIPC } from "@tauri-apps/api/mocks";
import { canvasStore } from "@/canvas/canvasStore";
import { createNodeElement } from "@/canvas/nodeElement";
import { cachedElements, forgetScene } from "@/canvas/sceneCache";
import { nodesStore } from "@/store/nodes";
import { workspacesStore, type Workspace } from "@/store/workspaces";
import { closeCardsOf } from "./closeCards";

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
    return stored({ w1: ["a", "b"], w2: ["c", "d"] }[id] ?? []);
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
