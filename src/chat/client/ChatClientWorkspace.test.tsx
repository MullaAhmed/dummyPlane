// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readSource } from "@/theme/cssBlocks";

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" } }));
vi.mock("@/engine/clientGate", () => ({ answerClientGate: () => new Promise(() => undefined) }));
const connected = vi.hoisted(() => vi.fn((): Promise<{ url?: string }> => new Promise(() => undefined)));
vi.mock("@/engine/sessions", () => ({ connected }));
const keeping = vi.hoisted(() => ({ on: 0 }));
vi.mock("@/engine/openProject", () => ({ keepOpenProject: () => (keeping.on++, () => void keeping.on--) }));
vi.mock("@/ipc/chatClient", () => ({ chatClientOpen: () => new Promise(() => undefined) }));
vi.mock("./bridge", async () => ({ clientTiedStore: (await import("zustand")).createStore(() => ({ tied: false })), onAroundPress: () => () => undefined, pageThreadStore: (await import("zustand")).createStore(() => ({ threadId: undefined })), nodeOnPage: () => null, connectClient: () => () => undefined, pathOfThread: () => "/e/t", tellClient: () => undefined }));
vi.mock("../Damaged", () => ({ UnlessDamaged: ({ children }: { children: unknown }) => children }));
vi.mock("./FramedBrowser", () => ({ FramedBrowser: () => <div data-framed-browser="" /> }));
vi.mock("../terminal/ChatDock", () => ({ ChatDock: () => <section data-chat-dock="" /> }));

const { ChatClientWorkspace, chatClientStore } = await import("./ChatClientWorkspace");
const { clientTiedStore } = await import("./bridge");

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
  clientTiedStore.setState({ tied: false });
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
  // Loaded, the page still draws the page's own start: the frame's ground stands over it until its screen is drawn.
  expect(pane.hasAttribute("data-page-shown")).toBe(false);
  expect(frame.className).toContain("opacity-0");
  expect(host.querySelector("[role=status]")).not.toBeNull();
  act(() => clientTiedStore.setState({ tied: true }));
  expect(pane.hasAttribute("data-page-shown")).toBe(true);
  expect(frame.className).not.toContain("opacity-0");
  expect(host.querySelector("[role=status]")).toBeNull();
});

it("draws no bar of its own over the page: the page's header carries the app's controls", () => {
  act(() => root.render(<ChatClientWorkspace nodeId={null} />));
  const pane = host.querySelector<HTMLElement>("[data-chat-client]")!;
  expect(host.querySelector("[data-chat-side-bar]")).toBeNull();
  expect(pane.firstElementChild!.hasAttribute("data-client-frame")).toBe(true);
});

it("lays the app's own browser in the frame's own box, which the bar over the page is no part of", () => {
  act(() => clientTiedStore.setState({ tied: true }));
  act(() => root.render(<ChatClientWorkspace nodeId={null} />));
  const box = host.querySelector<HTMLElement>("[data-client-frame]")!;
  // Placed by the frame's coordinates: one more thing in the box, or the box not positioned, would move it off its slot.
  expect([...box.children].map((child) => child.tagName + (child.hasAttribute("data-framed-browser") ? " browser" : ""))).toEqual(["IFRAME", "DIV browser"]);
  expect(box.classList.contains("relative")).toBe(true);
  // The blur's rule (index.css) looks for the box right under the pane.
  expect(box.parentElement!.hasAttribute("data-chat-client")).toBe(true);
});

it("says in plain words that it could not open, the error under them, and Try again opens it anew", async () => {
  chatClientStore.setState({ page: null, error: "spawn t3 ENOENT" });
  await act(async () => root.render(<ChatClientWorkspace nodeId={null} />));
  const problem = () => host.querySelector("[role=alert]");
  expect(problem()!.textContent).toContain("The Chat view could not open");
  expect(problem()!.querySelector(".font-mono")!.textContent).toBe("spawn t3 ENOENT");
  expect(host.querySelector(".dp-turning")).toBeNull();
  await act(async () => problem()!.querySelector("button")!.click());
  expect(problem()).toBeNull();
  expect(host.querySelector("[role=status]")!.textContent).toBe("Starting the engine…");
});

it("starts the engine again on Try again, once the failed start is over, and says a second failure", async () => {
  vi.resetModules();
  const fresh = await import("./ChatClientWorkspace");
  const log = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  connected.mockClear();
  connected.mockRejectedValueOnce(new Error("first")).mockRejectedValueOnce(new Error("second"));
  const { act: freshAct } = await import("react");
  const { createRoot: freshRoot } = await import("react-dom/client");
  const own = freshRoot(host);
  await freshAct(async () => own.render(<fresh.ChatClientWorkspace nodeId={null} />));
  expect(host.querySelector("[role=alert]")!.textContent).toContain("first");
  await freshAct(async () => host.querySelector<HTMLElement>("[role=alert] button")!.click());
  expect(connected).toHaveBeenCalledTimes(2);
  expect(host.querySelector("[role=alert]")!.textContent).toContain("second");
  await freshAct(async () => own.unmount());
  log.mockRestore();
});

it("drops the pane's blur only behind a drawn page, and never while the dock stands on it", () => {
  const rule = /:root\[data-palette\] \[data-chat-frame\]:has\(\[data-chat-client\]\[data-page-shown\] > \[data-client-frame\]\):not\(:has\(\[data-chat-dock\]\)\) \{\s*-webkit-backdrop-filter: none;\s*backdrop-filter: none;\s*\}/;
  expect(readSource("index.css")).toMatch(rule);
});

it("keeps the open project in the page's list for as long as it is shown", () => {
  act(() => root.render(<ChatClientWorkspace nodeId={null} />));
  expect(keeping.on).toBe(1);
  act(() => root.render(null));
  expect(keeping.on).toBe(0);
});
