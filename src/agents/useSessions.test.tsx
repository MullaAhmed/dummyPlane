// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { canvasStore } from "@/canvas/canvasStore";
import { loadScene } from "@/canvas/sceneCache";
import { workspacesStore, type Workspace } from "@/store/workspaces";
import { forgetStarted, OTHERS_AFTER_MS, OTHERS_AT_LATEST_MS, useSessions } from "./useSessions";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/canvas/sceneCache", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/canvas/sceneCache")>()), loadScene: vi.fn(() => Promise.resolve()) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const canvas = (id: string) => ({ id, name: id, kind: "canvas" }) as unknown as Workspace;
const drawn = () => canvasStore.setState({ api: {} as never });

beforeEach(() => {
  vi.useFakeTimers();
  // An idle moment comes at once.
  vi.stubGlobal("requestIdleCallback", (run: () => void) => setTimeout(run, 0));
  vi.stubGlobal("cancelIdleCallback", (id: number) => clearTimeout(id));
  forgetStarted();
  vi.mocked(loadScene).mockClear();
  canvasStore.setState({ api: null });
  workspacesStore.setState({ workspaces: [canvas("w1"), canvas("w2")], activeId: "w1", lastCanvasId: "w1" });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  canvasStore.setState({ api: null });
  workspacesStore.setState({ workspaces: [], activeId: null, lastCanvasId: null });
});

function Reads({ atRest }: { atRest: boolean }) {
  useSessions("all", "", { atRest });
  return null;
}
async function mount(atRest: boolean) {
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Reads atRest={atRest} />));
  return () => act(async () => root.unmount());
}
const pass = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));

it("reads the other canvases for the title bar's figure only once the first one has stood a while", async () => {
  const unmount = await mount(true);
  await pass(OTHERS_AFTER_MS + 100);
  expect(loadScene).not.toHaveBeenCalled();
  await act(async () => drawn());
  await pass(OTHERS_AFTER_MS - 100);
  expect(loadScene).not.toHaveBeenCalled();
  await pass(200);
  expect(vi.mocked(loadScene).mock.calls).toEqual([["w2"]]);
  await unmount();
});

it("reads them too where the app opened on no canvas", async () => {
  const unmount = await mount(true);
  await pass(OTHERS_AT_LATEST_MS + 100);
  expect(loadScene).toHaveBeenCalledWith("w2");
  await unmount();
});

it("reads them at once for the panel, which was opened to see them", async () => {
  const unmount = await mount(false);
  expect(vi.mocked(loadScene).mock.calls).toEqual([["w2"]]);
  await unmount();
});
