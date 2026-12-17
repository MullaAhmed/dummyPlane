// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { canvasStore, EMPTY_VIEW } from "@/canvas/canvasStore";
import { framesFromScene } from "@/canvas/groups";
import { FinishedStrips } from "@/canvas/overlay/FinishedStrips";
import { wirePaths } from "@/canvas/overlay/wirePaths";
import { foldedIn } from "@/canvas/strips";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ptySendText } from "@/ipc/pty";
import { installMinimizing, onAgentReported } from "@/nodes/terminal/minimize";
import type { TerminalPayload } from "@/nodes/types";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore, terminalOf } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspacesStore } from "@/store/workspaces";
import { familiesSettled } from "./families";
import { FRAME, messyFamily, messyRecords, ROOT, SUBS } from "./familyFixture";
import { CALM_MS, installFoldWatch, openFolded, setStripOpen } from "./foldWatch";

vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { NEVER: "never", IMMEDIATELY: "immediately" },
  newElementWith: (e: object, patch: object) => ({ ...e, ...patch }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The canvas on screen, its state derived at each change as Canvas.tsx does, its undoable steps counted. */
let scene: readonly ExcalidrawElement[] = [];
let app: Record<string, unknown>;
const steps: string[] = [];
const derive = () => {
  const store = canvasStore.getState();
  store.setFrames(framesFromScene(scene));
  store.setNodeIds(scene.filter((e) => e.type === "embeddable" && !e.isDeleted).map((e) => e.id));
  store.setWires(wirePaths(scene));
};
const api = {
  getSceneElements: () => scene.filter((e) => !e.isDeleted),
  getSceneElementsIncludingDeleted: () => scene,
  getAppState: () => app,
  updateScene: ({ elements, appState, captureUpdate }: { elements?: readonly ExcalidrawElement[]; appState?: Record<string, unknown>; captureUpdate?: string }) => {
    if (appState) app = { ...app, ...appState };
    if (!elements) return;
    scene = elements;
    steps.push(String(captureUpdate).toLowerCase());
    derive();
  },
};

const folded = () => foldedIn(scene, ROOT).map((e) => e.id);
const at = (id: string) => {
  const { x, y, width, height } = scene.find((e) => e.id === id)!;
  return { x, y, width, height };
};
const payload = (id: string) => terminalOf(nodesStore.getState().nodes[id])!;
const open = (id: string, fields: Partial<TerminalPayload> = {}) => nodesStore.getState().update(id, { minimized: undefined, lastReport: undefined, ...fields });
const activity = (id: string, now: "working" | "waiting") => {
  terminalStatusStore.getState().set(id, { state: "running" });
  agentActivityStore.setState((s) => ({ activities: { ...s.activities, [id]: { activity: now, since: 0 } } }) as never);
};
const calm = () => vi.advanceTimersByTime(CALM_MS + 20);
/** The pointer over the middle of node `id`, the view at the scene's origin, at 100 %. */
const pointAt = (id: string) => {
  const view = document.querySelector("[data-canvas-view]")!;
  const r = at(id);
  view.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 }));
};

let uninstall: () => void;
let root: Root;
let host: HTMLDivElement;

beforeEach(async () => {
  vi.useFakeTimers();
  mockIPC(() => undefined);
  steps.length = 0;
  app = {};
  document.body.innerHTML = '<div data-canvas-view=""></div>';
  workspacesStore.setState({ activeId: "w" } as never);
  terminalStatusStore.setState({ statuses: {} });
  agentActivityStore.setState({ activities: {} });
  nodesStore.setState({ nodes: messyRecords(SUBS.filter((id) => !["k2", "k3", "k7"].includes(id))) as never });
  scene = familiesSettled(messyFamily(["k2", "k3", "k7"]));
  canvasStore.setState({ api: api as never, activeNode: null, view: { ...EMPTY_VIEW, width: 1440, height: 900 } });
  derive();
  uninstall = installFoldWatch();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<TooltipProvider><FinishedStrips /></TooltipProvider>));
});
afterEach(async () => {
  await act(async () => root.unmount());
  uninstall();
  nodesStore.getState().forgetWorkspace("w");
  canvasStore.setState({ api: null, frames: [], wires: [], activeNode: null });
  workspacesStore.setState({ activeId: null } as never);
  clearMocks();
  vi.useRealTimers();
});

describe("an agent that reports", () => {
  it("joins the strip a moment later, in one move of its group outside the undo history", async () => {
    const [k3, k7] = [at("k3"), at("k7")];
    await act(async () => onAgentReported("k2", "termine", "Done"));
    // Its card at once, where it stood; nothing else has moved.
    expect(at("k2")).toMatchObject({ width: 280, height: 68 });
    expect([at("k3"), at("k7")]).toEqual([k3, k7]);
    expect(folded()).not.toContain("k2");
    await act(async () => calm());
    expect(folded()).toContain("k2");
    expect(at("k3").y).toBeLessThan(k3.y);
    expect(new Set(steps)).toEqual(new Set(["never"]));
    const writes = steps.length;
    await act(async () => calm());
    expect(steps).toHaveLength(writes);
  });

  it("stays out, blocked or failed", async () => {
    await act(async () => {
      onAgentReported("k2", "bloque", "Which one?");
      onAgentReported("k3", "echec", "No");
      calm();
    });
    expect(folded()).not.toContain("k2");
    expect(folded()).not.toContain("k3");
  });

  it("waits while the user types in a terminal the move would take away, and goes once they leave it", async () => {
    await act(async () => canvasStore.getState().setActiveNode("k3"));
    const k3 = at("k3");
    await act(async () => {
      onAgentReported("k2", "termine", "Done");
      calm();
      calm();
    });
    expect(at("k3")).toEqual(k3);
    expect(folded()).not.toContain("k2");
    await act(async () => {
      canvasStore.getState().setActiveNode(null);
      calm();
    });
    expect(folded()).toContain("k2");
    expect(at("k3").y).toBeLessThan(k3.y);
  });

  it("is never folded while the user is in it, nor while it is the one selected", async () => {
    for (const pick of [() => canvasStore.getState().setActiveNode("k7"), () => canvasStore.setState((s) => ({ activeNode: null, view: { ...s.view, selectedIds: ["k7"] } }))]) {
      await act(async () => pick());
      await act(async () => {
        onAgentReported("k7", "termine", "Done");
        calm();
        calm();
      });
      expect(folded()).not.toContain("k7");
    }
    await act(async () => {
      canvasStore.setState((s) => ({ view: { ...s.view, selectedIds: [] } }));
      calm();
    });
    expect(folded()).toContain("k7");
  });

  it("waits while a node it would move is under the pointer", async () => {
    pointAt("k3");
    await act(async () => {
      onAgentReported("k2", "termine", "Done");
      calm();
    });
    expect(folded()).not.toContain("k2");
    pointAt(ROOT);
    await act(async () => calm());
    expect(folded()).toContain("k2");
  });

  it("waits for the end of a drag", async () => {
    app = { selectedElementsAreBeingDragged: true };
    await act(async () => {
      onAgentReported("k2", "termine", "Done");
      calm();
    });
    expect(folded()).not.toContain("k2");
    app = {};
    await act(async () => calm());
    expect(folded()).toContain("k2");
  });
});

describe("an agent in the strip", () => {
  it("comes out, its terminal open, as a message reaches it", async () => {
    const off = installMinimizing();
    expect(folded()).toContain("k5");
    const [k3, strip] = [at("k3"), at("k5")];
    await act(async () => ptySendText("k5", "One more thing"));
    off();
    expect(payload("k5")).toMatchObject({ minimized: undefined, lastReport: undefined });
    expect(folded()).not.toContain("k5");
    expect(at("k5")).toMatchObject({ x: strip.x, y: strip.y, width: 720, height: 440 });
    expect(at("k3")).toEqual(k3);
    expect(scene.find((e) => e.id === "k5")!.locked).toBe(false);
    expect(new Set(steps)).toEqual(new Set(["never"]));
  });

  it("comes out at once when it waits for the user, as its card", async () => {
    await act(async () => {
      activity("k5", "waiting");
      vi.advanceTimersByTime(20);
    });
    expect(folded()).not.toContain("k5");
    expect(at("k5")).toMatchObject({ width: 280, height: 68 });
  });

  it("comes out without moving the terminal the user types in, nor closing up what was kept for it", async () => {
    await act(async () => canvasStore.getState().setActiveNode("k7"));
    const k7 = at("k7");
    await act(async () => {
      onAgentReported("k3", "termine", "Done");
      calm();
    });
    await act(async () => {
      activity("k5", "waiting");
      vi.advanceTimersByTime(20);
    });
    expect(folded()).not.toContain("k5");
    expect(at("k7")).toEqual(k7);
    await act(async () => calm());
    expect(at("k7")).toEqual(k7);
    // Once they leave it, the group closes up and k3 folds.
    await act(async () => {
      canvasStore.getState().setActiveNode(null);
      calm();
    });
    expect(folded()).toContain("k3");
    expect(at("k7").y).toBeLessThan(k7.y);
    const writes = steps.length;
    await act(async () => calm());
    expect(steps).toHaveLength(writes);
  });

  it("comes out without moving the node under the pointer", async () => {
    pointAt("k7");
    const k7 = at("k7");
    await act(async () => {
      onAgentReported("k3", "termine", "Done");
      calm();
      activity("k5", "waiting");
      vi.advanceTimersByTime(20);
    });
    expect(folded()).not.toContain("k5");
    expect(at("k7")).toEqual(k7);
  });

  it("has a terminal's size again when an undo puts the strip's back on one that opened since", async () => {
    const before = scene;
    await act(async () => setStripOpen(ROOT, true));
    await act(async () => openFolded("k6"));
    expect(at("k6").height).toBe(440);
    await act(async () => {
      api.updateScene({ elements: before, captureUpdate: "never" });
      vi.advanceTimersByTime(20);
    });
    expect(at("k6")).toMatchObject({ width: 720, height: 440 });
    expect(folded()).not.toContain("k6");
  });

  it("stays for a blink of work, and comes out when it goes on", async () => {
    await act(async () => {
      activity("k5", "working");
      vi.advanceTimersByTime(200);
    });
    expect(folded()).toContain("k5");
    await act(async () => calm());
    expect(folded()).not.toContain("k5");
  });

  it("comes out when its group is ungrouped", async () => {
    await act(async () => {
      api.updateScene({ elements: scene.map((e) => (e.id === FRAME ? ({ ...e, isDeleted: true } as ExcalidrawElement) : e.frameId === FRAME ? ({ ...e, frameId: null } as ExcalidrawElement) : e)), captureUpdate: "immediately" });
      vi.advanceTimersByTime(20);
    });
    expect(folded()).toEqual([]);
    expect(at("k5")).toMatchObject({ width: 280, height: 68 });
  });
});

describe("the strip on the canvas", () => {
  const strip = () => host.querySelector<HTMLElement>(`[data-strip="${ROOT}"]`)!;
  const head = () => strip().querySelector<HTMLButtonElement>("button[aria-expanded]")!;

  it("says how many are finished and who, one line where their cards stood", () => {
    expect(head().textContent).toBe(`6 finished${folded().join(", ")}`);
    expect(head().getAttribute("aria-expanded")).toBe("false");
    expect(strip().style.width).toBe("720px");
    expect(strip().style.height).toBe("68px");
  });

  it("opens into the cards with a press and folds again, each one undoable step", async () => {
    await act(async () => head().click());
    expect(steps).toEqual(["immediately"]);
    expect(head().getAttribute("aria-expanded")).toBe("true");
    expect([...strip().querySelectorAll<HTMLElement>("[data-strip-card]")].map((c) => c.dataset.stripCard)).toEqual(folded());
    expect(strip().querySelectorAll("[data-minimized]")).toHaveLength(6);
    await act(async () => head().click());
    expect(steps).toEqual(["immediately", "immediately"]);
    expect(strip().querySelector("[data-strip-card]")).toBeNull();
  });

  it("opens an agent's terminal with a press on its card, selected, the rest staying folded", async () => {
    await act(async () => head().click());
    await act(async () => strip().querySelector<HTMLElement>('[data-strip-card="k6"]')!.click());
    expect(payload("k6").minimized).toBeUndefined();
    expect(at("k6")).toMatchObject({ width: 720, height: 440 });
    expect(app.selectedElementIds).toEqual({ k6: true });
    expect(folded()).toEqual(["k1", "k1a", "k1b", "k4", "k5"].filter((id) => folded().includes(id)));
    expect(folded()).toHaveLength(5);
    // It stays open: it is finished, and the user's to shrink again.
    await act(async () => calm());
    expect(folded()).not.toContain("k6");
  });

  it("lights the name the picked agent's lines run to", async () => {
    expect(strip().querySelector("[data-lit]")).toBeNull();
    await act(async () => canvasStore.setState((s) => ({ view: { ...s.view, selectedIds: ["k3"] } })));
    expect([...strip().querySelectorAll<HTMLElement>("[data-strip-name][data-lit]")].map((n) => n.dataset.stripName)).toEqual(["k6"]);
  });

  it("leaves the pointer to a drawing tool", async () => {
    expect(head().className).toContain("pointer-events-auto");
    await act(async () => canvasStore.setState((s) => ({ view: { ...s.view, tool: "rectangle" } })));
    expect(head().className).not.toContain("pointer-events-auto");
  });
});

it("a terminal the user opened again from its card folds once they shrink it", async () => {
  await act(async () => {
    open("k2");
    nodesStore.getState().update("k2", { minimized: true, lastReport: { status: "done", summary: "x" } });
    calm();
  });
  expect(folded()).toContain("k2");
});
