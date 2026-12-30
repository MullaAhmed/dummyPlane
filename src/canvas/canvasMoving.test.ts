// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readSource } from "@/theme/cssBlocks";
import { canvasStore, EMPTY_VIEW } from "./canvasStore";
import { MOVE_MIN_MS, MOVING_ATTRIBUTE, REST_MS, watchCanvasMoving } from "./canvasMoving";

let stop: () => void;
const root = document.documentElement;
const moving = () => root.hasAttribute(MOVING_ATTRIBUTE);
/** One frame of a pan: the view a little further, 16 ms later. */
const frame = (dx: number) => {
  vi.advanceTimersByTime(16);
  canvasStore.setState((s) => ({ view: { ...s.view, scrollX: s.view.scrollX + dx } }));
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  canvasStore.setState({ view: { ...EMPTY_VIEW, width: 1000, height: 800 } });
  stop = watchCanvasMoving(root);
});

afterEach(() => {
  stop();
  vi.useRealTimers();
});

it("lays the blur down only once the canvas has moved a while, and brings it back after a rest", () => {
  // A jump to a node, or a nudge, keeps the blur.
  frame(10);
  frame(10);
  expect(moving()).toBe(false);
  vi.advanceTimersByTime(REST_MS + 1);
  expect(moving()).toBe(false);
  // A pan: marked once it has lasted MOVE_MIN_MS, and for as long as it goes on.
  for (let i = 0; i < Math.ceil(MOVE_MIN_MS / 16) + 1; i++) frame(10);
  expect(moving()).toBe(true);
  for (let i = 0; i < 30; i++) frame(-10);
  expect(moving()).toBe(true);
  // Still, it comes back at rest, not before.
  vi.advanceTimersByTime(REST_MS - 20);
  expect(moving()).toBe(true);
  vi.advanceTimersByTime(30);
  expect(moving()).toBe(false);
});

it("takes a zoom for a move, and a change of anything else for none", () => {
  for (let i = 0; i < 10; i++) {
    vi.advanceTimersByTime(16);
    canvasStore.setState((s) => ({ view: { ...s.view, zoom: s.view.zoom * 1.02 } }));
  }
  expect(moving()).toBe(true);
  vi.advanceTimersByTime(REST_MS + 1);
  for (let i = 0; i < 10; i++) {
    vi.advanceTimersByTime(16);
    canvasStore.setState((s) => ({ view: { ...s.view, width: s.view.width + 1, selectedIds: [`n${i}`] } }));
  }
  expect(moving()).toBe(false);
});

it("leaves the root unmarked when it stops watching mid-move", () => {
  for (let i = 0; i < 10; i++) frame(10);
  expect(moving()).toBe(true);
  stop();
  expect(moving()).toBe(false);
  stop = () => undefined;
});

it("is read by the glass alone: every blur off while it is there, the tints as they are, one blur per chat card", () => {
  const css = readSource("index.css");
  const [, panes, body] = /:root\[data-palette\]\[data-canvas-moving\]\s*:is\(([^{]*)\) \{([^}]*)\}/.exec(css)!;
  expect(body).toMatch(/^\s*-webkit-backdrop-filter: none !important;\s*backdrop-filter: none !important;\s*$/);
  for (const pane of [".dp-glass", "[data-chat]", "[data-kanban]", "[data-note]", "[data-output]", "[data-file-node]", "[data-browser-node]", "[data-fleet]", "[data-far-card]", "[data-node-chrome]", "[data-terminal-body]", "[data-group-label]", "[data-step-label]", "[data-frost-pane]"]) expect(panes).toContain(pane);
  // A variable on <html>, or a selector that names every element, restyles the whole page as a pan begins and as it ends.
  // And the glass a terminal node's body carries behind its content.
  expect(css).toMatch(/:root\[data-palette\]\[data-canvas-moving\] \[data-terminal\] > \[data-terminal-body\]::before \{\s*-webkit-backdrop-filter: none;\s*backdrop-filter: none;\s*\}/);
  expect(css.match(/\[data-canvas-moving\]/g)).toHaveLength(3);
  expect(panes).not.toMatch(/\*|:not\(/);
  // The second rule: what floats over the canvas stands on the solid ground meanwhile, the panes by name alone.
  const [, floating, ground] = [...css.matchAll(/:root\[data-palette\]\[data-canvas-moving\]\s*:is\(([^{]*)\) \{([^}]*)\}/g)][1];
  expect(ground).toMatch(/^\s*--dp-surface: var\(--dp-glass-solid\);\s*$/);
  for (const pane of ["[data-agents-panel]", "[data-selection-panel]", '[data-slot="popover-content"]', "[data-waiting-notice]"]) expect(floating).toContain(pane);
  expect(floating).not.toMatch(/\*|:not\(|data-node|data-kanban/);
  expect(css).toMatch(/:root\[data-palette\] \[data-chat\] \{\s*-webkit-backdrop-filter: var\(--dp-glass-blur-canvas\);\s*backdrop-filter: var\(--dp-glass-blur-canvas\);\s*\}/);
  expect(css).toMatch(/:root\[data-palette\] :is\(\[data-chat\] > header, \[data-chat\] > \[data-chat-body\], \[data-chat\] \[data-agent-foot\]\) \{\s*-webkit-backdrop-filter: none;\s*backdrop-filter: none;\s*\}/);
});
