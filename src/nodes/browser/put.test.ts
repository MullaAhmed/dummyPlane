// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";

vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" },
  newElementWith: (e: object, patch: object) => ({ ...e, ...patch }),
  convertToExcalidrawElements: vi.fn(() => []),
}));
const scene = vi.hoisted(() => ({ elements: [] as any[] }));
vi.mock("@/agents/sceneAccess", () => ({
  sceneAccess: () => ({ shown: false, elements: () => scene.elements, write: (next: any[]) => (scene.elements = [...next]) }),
}));
const show = vi.hoisted(() => vi.fn());
vi.mock("@/chat/chatViewStore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/chat/chatViewStore")>()), showOnCanvas: show }));

import { createNodeElement, nodeKindOf } from "@/canvas/nodeElement";
import { nodesStore } from "@/store/nodes";
import { putBrowserOnCanvas } from "./put";

const live = () => scene.elements.filter((e: ExcalidrawElement) => !e.isDeleted);
const browsers = () => live().filter((e: ExcalidrawElement) => nodeKindOf(e) === "browser");

beforeEach(async () => {
  mockIPC(() => undefined);
  show.mockClear();
  nodesStore.setState({ nodes: {} });
  await nodesStore.getState().create("quill", { workspaceId: "w", kind: "terminal", payload: { title: "Quill", name: "Quill", agent: "claude", cwd: "/work", shell: "default", command: "" } });
  scene.elements = [{ ...createNodeElement("terminal", { x: 0, y: 0 }), id: "quill" }];
});

it("stands the chat's browser beside its card, wired to it, and shows it", async () => {
  await putBrowserOnCanvas("quill");
  const [made] = browsers();
  expect(nodesStore.getState().nodes[made.id]).toMatchObject({ workspaceId: "w", kind: "browser", payload: { chatId: "quill" } });
  const card = live().find((e: ExcalidrawElement) => e.id === "quill");
  expect(made.x).toBeGreaterThan(card.x + card.width);
  const wire = live().find((e: any) => e.type === "arrow");
  expect([wire.startBinding.elementId, wire.endBinding.elementId]).toEqual(["quill", made.id]);
  expect(show).toHaveBeenCalledWith(made.id);
});

it("makes one for a chat, however often it is asked", async () => {
  await Promise.all([putBrowserOnCanvas("quill"), putBrowserOnCanvas("quill")]);
  await putBrowserOnCanvas("quill");
  expect(browsers()).toHaveLength(1);
  expect(show).toHaveBeenCalledTimes(3);
});
