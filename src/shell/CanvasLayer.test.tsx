// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { chatClientStore } from "@/chat/client/ChatClientWorkspace";
import { workspacesStore, type Workspace } from "@/store/workspaces";
import { CanvasLayer } from "./CanvasLayer";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/canvas/Canvas", () => ({ Canvas: ({ workspaceId }: { workspaceId: string }) => <div data-canvas={workspaceId} /> }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
const draw = (chatOpen: boolean) => act(async () => root.render(<CanvasLayer chatOpen={chatOpen} fallback={() => null} />));
const canvas = () => document.querySelector<HTMLElement>("[data-canvas]");
/** Not drawn at all, and out of the keyboard's and the screen readers' reach. */
const undrawn = () => canvas()?.closest("[inert]")?.className.includes("content-visibility:hidden") === true;

beforeEach(() => {
  workspacesStore.setState({ activeId: "w1", lastCanvasId: null, workspaces: ["w1", "w2", "code"].map((id) => ({ id, name: id, kind: id === "code" ? "code" : "canvas" }) as unknown as Workspace) });
  chatClientStore.setState({ page: null, error: null });
  root = createRoot(document.body.appendChild(document.createElement("div")));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

it("does not draw the canvas under the chat view, nor lets the keyboard in, and shows the same one after it", async () => {
  await draw(false);
  const before = canvas();
  expect(undrawn()).toBe(false);
  await draw(true);
  expect(undrawn()).toBe(true);
  await draw(false);
  expect(undrawn()).toBe(false);
  expect(canvas()).toBe(before);
});

it("leaves the canvas able to take the keyboard under the app's own chat view, which closes by that", async () => {
  chatClientStore.setState({ page: "off" });
  await draw(true);
  expect(canvas()!.closest("[inert]")).toBeNull();
  expect(canvas()!.parentElement!.className).toContain("opacity-0");
  expect(canvas()!.parentElement!.className).not.toContain("content-visibility");
});
