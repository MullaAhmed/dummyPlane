// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vitest";
import { holdFoldsForStrip, moveStrip, setStripOpen } from "@/agents/foldWatch";
import { canvasStore, EMPTY_VIEW } from "@/canvas/canvasStore";
import { FinishedStrips } from "./FinishedStrips";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/agents/foldWatch", () => ({ holdFoldsForStrip: vi.fn(), moveStrip: vi.fn(() => true), openFolded: vi.fn(), setStripOpen: vi.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const strip = { rootId: "batman", ids: ["robin", "cyborg"], open: false, x: 100, y: 200, width: 720, height: 68 };

async function shown() {
  canvasStore.setState({ view: { ...EMPTY_VIEW, zoom: 0.5, tool: "selection" }, frames: [{ id: "f", memberIds: ["batman"], group: {}, strips: [strip] }] as never });
  const host = document.createElement("div");
  document.body.append(host);
  await act(async () => createRoot(host).render(<FinishedStrips />));
  return { section: host.querySelector<HTMLElement>("[data-strip]")!, line: host.querySelector<HTMLElement>("[data-strip] button")! };
}

const pointer = (on: Element, type: string, x: number, y: number) => act(() => void on.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, clientX: x, clientY: y })));
const click = (on: HTMLElement) => act(() => on.click());

beforeEach(() => {
  vi.clearAllMocks();
  Element.prototype.setPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn(() => true);
});

it("opens on a press that stays put", async () => {
  const { line } = await shown();
  await pointer(line, "pointerdown", 10, 10);
  await pointer(line, "pointermove", 12, 11);
  await pointer(line, "pointerup", 12, 11);
  await click(line);
  expect(setStripOpen).toHaveBeenCalledWith("batman", true);
  expect(moveStrip).not.toHaveBeenCalled();
  expect(holdFoldsForStrip).not.toHaveBeenCalled();
});

it("follows the pointer once dragged, in the scene's units, and stays where it is let go: the click that ends it opens nothing", async () => {
  const { section, line } = await shown();
  await pointer(line, "pointerdown", 10, 10);
  await pointer(line, "pointermove", 60, 110);
  expect(holdFoldsForStrip).toHaveBeenLastCalledWith(true);
  // 50 by 100 px on a screen at half the scene's size.
  expect(section.style.transform).toBe("translate(100px, 200px)");
  await pointer(line, "pointerup", 60, 110);
  expect(moveStrip).toHaveBeenCalledWith("batman", { x: 100, y: 200 });
  expect(holdFoldsForStrip).toHaveBeenLastCalledWith(false);
  await click(line);
  expect(setStripOpen).not.toHaveBeenCalled();
  // The next press is a press again.
  await click(line);
  await pointer(line, "pointerdown", 10, 10);
  await pointer(line, "pointerup", 10, 10);
  await click(line);
  expect(setStripOpen).toHaveBeenCalledTimes(2);
});

it("says what a press does in the app's hint, never in Windows' own", async () => {
  const { line } = await shown();
  expect(line.getAttribute("title")).toBeNull();
  expect(line.dataset.slot).toBe("tooltip-trigger");
});

it("goes back where it was when the drag is called off", async () => {
  const { section, line } = await shown();
  await pointer(line, "pointerdown", 10, 10);
  await pointer(line, "pointermove", 60, 110);
  await pointer(line, "pointercancel", 60, 110);
  expect(moveStrip).not.toHaveBeenCalled();
  expect(section.style.transform).toBe("");
  expect(holdFoldsForStrip).toHaveBeenLastCalledWith(false);
});
