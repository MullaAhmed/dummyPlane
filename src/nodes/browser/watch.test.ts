// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" } }));

import { canvasStore } from "@/canvas/canvasStore";
import { createNodeElement } from "@/canvas/nodeElement";
import { nodesStore } from "@/store/nodes";
import { onChatsGone, watchBrowsers } from "./watch";

const frame = () => new Promise((done) => requestAnimationFrame(done));

it("takes the browser off with its chat and brings it back with the chat's undo, outside the history", async () => {
  mockIPC(() => undefined);
  await nodesStore.getState().create("web", { workspaceId: "w", kind: "browser", payload: { chatId: "quill" } });
  let elements: any[] = [
    { ...createNodeElement("terminal", { x: 0, y: 0 }), id: "quill", isDeleted: true },
    { ...createNodeElement("browser", { x: 900, y: 0 }), id: "web" },
  ];
  const updates = vi.fn((update: { elements: any[] }) => (elements = update.elements));
  canvasStore.setState({ api: { getSceneElementsIncludingDeleted: () => elements, updateScene: updates } as never });

  onChatsGone(["quill"]);
  await frame();
  expect(elements[1].isDeleted).toBe(true);
  expect(nodesStore.getState().isClosed("web")).toBe(true);
  expect(updates).toHaveBeenLastCalledWith(expect.objectContaining({ captureUpdate: "never" }));

  elements = elements.map((e) => (e.id === "quill" ? { ...e, isDeleted: false } : e));
  watchBrowsers(elements);
  await frame();
  expect(elements[1].isDeleted).toBe(false);
  expect(updates).toHaveBeenCalledTimes(2);
});
