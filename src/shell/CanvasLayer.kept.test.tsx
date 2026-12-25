// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { workspacesStore, type Workspace } from "@/store/workspaces";
import { CanvasLayer } from "./CanvasLayer";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/canvas/Canvas", () => ({ Canvas: ({ workspaceId }: { workspaceId: string }) => <div data-canvas={workspaceId} /> }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
const canvas = () => document.querySelector<HTMLElement>("[data-canvas]");
/** Not drawn at all, and out of the keyboard's and the screen readers' reach. */
const undrawn = () => canvas()?.closest("[inert]")?.className.includes("content-visibility:hidden") === true;

beforeEach(async () => {
  workspacesStore.setState({ activeId: "w1", lastCanvasId: null, workspaces: ["w1", "w2", "code"].map((id) => ({ id, name: id, kind: id === "code" ? "code" : "canvas" }) as unknown as Workspace) });
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<CanvasLayer chatOpen={false} fallback={() => null} />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

it("keeps the canvas under a tab that is none, undrawn, and never one canvas in another's place", async () => {
  const before = canvas();
  await act(async () => workspacesStore.getState().select("code"));
  expect(canvas()).toBe(before);
  expect(undrawn()).toBe(true);
  await act(async () => workspacesStore.getState().select("w1"));
  expect(canvas()).toBe(before);
  expect(undrawn()).toBe(false);
  await act(async () => workspacesStore.getState().select("w2"));
  expect(document.querySelectorAll("[data-canvas]")).toHaveLength(1);
  expect(canvas()!.dataset.canvas).toBe("w2");
  expect(canvas()).not.toBe(before);
});
