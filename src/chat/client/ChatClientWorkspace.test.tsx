// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readSource } from "@/theme/cssBlocks";

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" } }));
vi.mock("@/engine/clientGate", () => ({ answerClientGate: () => new Promise(() => undefined) }));
vi.mock("@/engine/sessions", () => ({ connected: () => new Promise(() => undefined) }));
vi.mock("@/ipc/chatClient", () => ({ chatClientOpen: () => new Promise(() => undefined) }));
vi.mock("./bridge", async () => ({ pageThreadStore: (await import("zustand")).createStore(() => ({ threadId: undefined })), nodeOnPage: () => null, connectClient: () => () => undefined, pathOfThread: () => "/e/t", tellClient: () => undefined }));
vi.mock("../Damaged", () => ({ UnlessDamaged: ({ children }: { children: unknown }) => children }));
vi.mock("../terminal/ChatDock", () => ({ ChatDock: () => <section data-chat-dock="" /> }));

const { ChatClientWorkspace, chatClientStore } = await import("./ChatClientWorkspace");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  chatClientStore.setState({ page: { url: "http://dp-live.localhost:1/", environmentId: "e" }, error: null });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

it("marks the pane once the page has drawn, so its unseen blur is dropped", () => {
  act(() => root.render(<ChatClientWorkspace nodeId={null} />));
  const pane = host.querySelector<HTMLElement>("[data-chat-client]")!;
  const frame = pane.querySelector("iframe")!;
  // Loading, the pane is seen around the page's empty frame: its glass stays.
  expect(pane.hasAttribute("data-page-shown")).toBe(false);
  act(() => void frame.dispatchEvent(new Event("load")));
  expect(pane.hasAttribute("data-page-shown")).toBe(true);
});

it("drops the pane's blur only behind a drawn page, and never while the dock stands on it", () => {
  const rule = /:root\[data-palette\] \[data-chat-client\]\[data-page-shown\]:has\(> iframe\):not\(:has\(> \[data-chat-dock\]\)\) \{\s*-webkit-backdrop-filter: none;\s*backdrop-filter: none;\s*\}/;
  expect(readSource("index.css")).toMatch(rule);
});
