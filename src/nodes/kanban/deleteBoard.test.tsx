// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { nodesStore } from "@/store/nodes";
import { KanbanNode } from "./KanbanNode";

vi.mock("@excalidraw/excalidraw", () => ({}));
const links = vi.hoisted(() => ({ worked: false }));
vi.mock("@/agents/boardLinks", async (original) => ({ ...(await original<object>()), missionRunsBoard: () => links.worked }));
const removal = vi.hoisted(() => ({ restore: vi.fn(), removeNodes: vi.fn() }));
vi.mock("@/agents/nodeRemoval", async (original) => ({ ...(await original<object>()), removeNodes: removal.removeNodes }));
const toast = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), info: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The board's menu open, and its rows. */
async function menuOf(id: string) {
  mockIPC(() => undefined);
  await nodesStore.getState().create(id, { workspaceId: "w1", kind: "kanban", payload: { columns: [{ id: "todo", title: "To do", cardIds: [] }], cards: {} } });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(<KanbanNode nodeId={id} />));
  await act(async () => void host.querySelector('button[aria-label="Board menu"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  const rows = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  return { rows, last: rows[rows.length - 1], unmount: () => act(async () => root.unmount()).then(() => document.body.replaceChildren()) };
}

it("deletes the board from the last row of its menu, in red, with an Undo that brings it back", async () => {
  removal.removeNodes.mockReturnValue({ ids: ["gone"], restore: removal.restore });
  const menu = await menuOf("gone");
  expect(menu.last.textContent).toBe("Delete board");
  expect(menu.last.dataset.variant).toBe("destructive");
  await act(async () => menu.last.click());
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(removal.removeNodes).toHaveBeenCalledWith("w1", ["gone"]);
  expect(toast.success).toHaveBeenCalledWith("Board deleted", { action: expect.objectContaining({ label: "Undo" }) });
  toast.success.mock.calls[0][1].action.onClick();
  expect(removal.restore).toHaveBeenCalled();
  await menu.unmount();
});

it("refuses while a mission works the board", async () => {
  removal.removeNodes.mockClear();
  links.worked = true;
  const menu = await menuOf("worked");
  expect(menu.last.textContent).toBe("Delete board");
  expect(menu.last.hasAttribute("data-disabled")).toBe(true);
  await act(async () => menu.last.click());
  expect(removal.removeNodes).not.toHaveBeenCalled();
  links.worked = false;
  await menu.unmount();
});
