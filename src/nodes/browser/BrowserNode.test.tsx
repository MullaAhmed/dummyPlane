// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@excalidraw/excalidraw", () => ({}));
const asked = vi.hoisted(() => ({ inSight: true as boolean | undefined }));
vi.mock("@/chat/beside/browser/ChatBrowser", () => ({
  ChatBrowser: ({ inSight, cover }: { inSight?: boolean; cover?: ReactNode }) => {
    asked.inSight = inSight;
    return <div data-surface="">{cover}</div>;
  },
}));

import { chatViewStore } from "@/chat/chatViewStore";
import { TooltipProvider } from "@/components/ui/tooltip";
import { farStore } from "@/nodes/far/farZoom";
import { nodesStore } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import BrowserNode from "./BrowserNode";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;

beforeEach(async () => {
  chatViewStore.setState({ open: false });
  nodesStore.setState({
    nodes: {
      quill: { workspaceId: "w", kind: "terminal", payload: { title: "Quill", name: "Quill", agent: "claude", cwd: "/work", shell: "default", command: "" } },
      web: { workspaceId: "w", kind: "browser", payload: { chatId: "quill", title: "Release checklist" } },
    },
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <TooltipProvider>
        <BrowserNode nodeId="web" />
      </TooltipProvider>,
    ),
  );
});

afterEach(async () => {
  await act(async () => root.unmount());
  workspacesStore.setState({ activeId: null });
  document.body.replaceChildren();
});

it("is in sight while the canvas is near and uncovered, and names its page when too far to read", async () => {
  expect(host.textContent).toContain("Release checklist");
  expect(host.textContent).toContain("Quill's browser");
  expect(asked.inSight).toBe(true);
  expect(host.querySelector("[data-browser-far]")).toBeNull();
  const near = farStore.getState();
  await act(async () => farStore.setState({ ...near, far: true }));
  expect(asked.inSight).toBe(false);
  expect(host.querySelector("[data-browser-far]")!.textContent).toContain("Release checklist");
  await act(async () => farStore.setState(near));
  await act(async () => chatViewStore.setState({ open: true }));
  expect(asked.inSight).toBe(false);
});

it("is out of sight under another tab, where its canvas is kept", async () => {
  await act(async () => workspacesStore.setState({ activeId: "code" }));
  expect(asked.inSight).toBe(false);
  await act(async () => workspacesStore.setState({ activeId: "w" }));
  expect(asked.inSight).toBe(true);
});

it("says its chat is gone", async () => {
  await act(async () => nodesStore.setState((s) => ({ nodes: { web: s.nodes.web } })));
  expect(host.textContent).toContain("Its chat is gone");
});
