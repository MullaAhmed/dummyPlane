// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { nodesStore } from "@/store/nodes";
import { FileNode } from "./FileNode";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/ipc/studio", () => ({ studioRead: vi.fn(() => Promise.resolve({ text: "" })) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("copies its dummyplane:// link from its header, which an agent reads with read_node", async () => {
  const writeText = vi.fn(() => Promise.resolve());
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  nodesStore.setState({ nodes: { f1: { workspaceId: "w1", kind: "file", payload: { path: "docs/README.md" } } } });
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<FileNode nodeId="f1" />));
  await act(async () => host.querySelector<HTMLButtonElement>("button[aria-label='Copy link']")!.click());
  expect(writeText).toHaveBeenCalledWith("dummyplane://file/f1");
  await act(async () => root.unmount());
});
