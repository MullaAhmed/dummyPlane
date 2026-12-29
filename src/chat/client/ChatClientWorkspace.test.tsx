// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readSource } from "@/theme/cssBlocks";

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" } }));
vi.mock("@/engine/clientGate", () => ({ answerClientGate: () => Promise.resolve(() => undefined) }));
// The engine's link as it is, over a start the test answers.
const engine = vi.hoisted(() => ({ connect: vi.fn((): Promise<unknown> => new Promise(() => undefined)) }));
vi.mock("@/engine/link", async () => ({ engineLink: (await import("@/engine/supervisor")).superviseEngine({ connect: () => engine.connect() as never, probe: () => Promise.resolve(), isBlocked: (error) => /^engine-(owned|damaged):/.test(error instanceof Error ? error.message : String(error)) }) }));
const keeping = vi.hoisted(() => ({ on: 0 }));
vi.mock("@/engine/openProject", () => ({ keepOpenProject: () => (keeping.on++, () => void keeping.on--) }));
const chatClientOpen = vi.hoisted(() => vi.fn(() => Promise.resolve({ available: true, url: "http://dp-live.localhost:1/" })));
vi.mock("@/ipc/chatClient", () => ({ chatClientOpen }));
const said = vi.hoisted(() => [] as Record<string, unknown>[]);
const ties = vi.hoisted(() => [] as unknown[][]);
vi.mock("./bridge", async () => ({ clientTiedStore: (await import("zustand")).createStore(() => ({ tied: false })), onAroundPress: () => () => undefined, pageThreadStore: (await import("zustand")).createStore(() => ({ threadId: undefined })), nodeOnPage: () => null, connectClient: (...args: unknown[]) => (ties.push(args), () => undefined), pathOfThread: () => "/e/t", tellClient: (message: Record<string, unknown>) => void said.push(message) }));
vi.mock("../Damaged", () => ({ UnlessDamaged: ({ children }: { children: unknown }) => children }));
vi.mock("./FramedBrowser", () => ({ FramedBrowser: () => <div data-framed-browser="" /> }));
vi.mock("./FramedGuard", () => ({ FramedGuard: () => null }));
vi.mock("../terminal/ChatDock", () => ({ ChatDock: () => <section data-chat-dock="" /> }));

const { ChatClientWorkspace, chatClientStore } = await import("./ChatClientWorkspace");
const { clientTiedStore } = await import("./bridge");
const { followChat, openChatView, openPageScreen } = await import("../chatViewStore");
const { engineLink } = await import("@/engine/link");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  engine.connect.mockReset().mockReturnValue(new Promise(() => undefined));
  chatClientOpen.mockClear();
  said.length = 0;
  ties.length = 0;
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve({ json: () => Promise.resolve({ environmentId: "e" }) })));
  chatClientStore.setState({ page: { url: "http://dp-live.localhost:1/", environmentId: "e" }, error: null });
});

afterEach(() => {
  clientTiedStore.setState({ tied: false });
  act(() => root.unmount());
  act(() => engineLink.release());
  vi.useRealTimers();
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

const alert = () => host.querySelector("[role=alert]");
const again = () => [...host.querySelectorAll("button")].find((button) => button.textContent === "Try again")!;
const open = () => act(async () => root.render(<ChatClientWorkspace nodeId={null} />));
/** An engine reached at `url`, and its end. */
function reached(url: string) {
  let end = () => {};
  const connection = { url, closed: false, close: () => undefined, call: () => Promise.resolve({}), onClose: (heard: () => void) => ((end = heard), () => undefined) };
  return { connection, end: () => act(async () => end()) };
}

it("says at once that the engine did not start, what to do, and goes on by itself once it is there", async () => {
  vi.useFakeTimers();
  chatClientStore.setState({ page: null });
  engine.connect.mockRejectedValue(new Error("engine-failed: it ended with code 1"));
  await open();
  await act(async () => vi.advanceTimersByTimeAsync(0));
  expect(alert()!.textContent).toContain("The chat could not reach the engine");
  expect(alert()!.textContent).toContain("If it fails again, restart dummyPlane");
  expect(alert()!.querySelector(".font-mono")!.textContent).toBe("it ended with code 1");
  // Its next tries do not hide it.
  await act(async () => vi.advanceTimersByTimeAsync(5_000));
  expect(alert()).not.toBeNull();
  engine.connect.mockResolvedValue(reached("http://127.0.0.1:7").connection);
  await act(async () => vi.advanceTimersByTimeAsync(31_000));
  expect(alert()).toBeNull();
  expect(host.querySelector("iframe")).not.toBeNull();
});

it("starts the engine on Try again, without its wait, and says a second failure", async () => {
  vi.useFakeTimers();
  chatClientStore.setState({ page: null });
  engine.connect.mockRejectedValue(new Error("engine-failed: first"));
  await open();
  // Far into the waits between two tries.
  await act(async () => vi.advanceTimersByTimeAsync(40_000));
  const before = engine.connect.mock.calls.length;
  let fail = (_: Error) => {};
  engine.connect.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)));
  await act(async () => again().click());
  expect(engine.connect).toHaveBeenCalledTimes(before + 1);
  expect(alert()).toBeNull();
  expect(host.querySelector("[role=status]")!.textContent).toBe("Starting the engine…");
  await act(async () => fail(new Error("engine-failed: second")));
  expect(alert()!.textContent).toContain("second");
});

it("says over the page that the engine is lost, the page kept, and opens the proxy on the engine that comes back", async () => {
  vi.useFakeTimers();
  chatClientStore.setState({ page: null });
  const first = reached("http://127.0.0.1:7");
  engine.connect.mockResolvedValueOnce(first.connection).mockRejectedValue(new Error("engine-failed: gone"));
  await open();
  await act(async () => vi.advanceTimersByTimeAsync(0));
  const frame = host.querySelector("iframe");
  expect(frame).not.toBeNull();
  await act(async () => clientTiedStore.setState({ tied: true }));
  await first.end();
  await act(async () => vi.advanceTimersByTimeAsync(300));
  expect(alert()!.textContent).toContain("The chat could not reach the engine");
  expect(said.at(-1)).toEqual({ dp: "engine", said: true });
  // On another port, as each start of it is.
  engine.connect.mockResolvedValue(reached("http://127.0.0.1:8").connection);
  await act(async () => again().click());
  await act(async () => vi.advanceTimersByTimeAsync(0));
  expect(alert()).toBeNull();
  expect(fetch).toHaveBeenLastCalledWith("http://127.0.0.1:8/.well-known/t3/environment", expect.anything());
  expect(chatClientOpen).toHaveBeenCalledTimes(2);
  expect(said).toContainEqual({ dp: "engine", said: false, back: true });
  expect(host.querySelector("iframe")).toBe(frame);
  expect(ties).toHaveLength(1);
});

it("opens the page anew after the chats' database stopped the engine, which took its place", async () => {
  chatClientStore.setState({ page: null });
  const first = reached("http://127.0.0.1:7");
  engine.connect.mockResolvedValueOnce(first.connection).mockRejectedValueOnce("engine-damaged: copy=none: hurt");
  await open();
  vi.useFakeTimers();
  await first.end();
  vi.useRealTimers();
  await act(async () => engineLink.retryNow());
  expect(chatClientStore.getState().page).toBeNull();
  engine.connect.mockResolvedValue(reached("http://127.0.0.1:8").connection);
  await act(async () => engineLink.retryNow());
  await vi.waitFor(() => expect(host.querySelector("iframe")).not.toBeNull());
  expect(ties).toHaveLength(2);
});

it("tries the page alone when the engine is there and the page could not open", async () => {
  const log = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  chatClientStore.setState({ page: null });
  engine.connect.mockResolvedValue(reached("http://127.0.0.1:7").connection);
  chatClientOpen.mockRejectedValueOnce(new Error("chat-client-failed: no port"));
  await open();
  await act(async () => new Promise((resolve) => setTimeout(resolve)));
  expect(alert()!.textContent).toContain("The Chat view could not open");
  await act(async () => again().click());
  await act(async () => new Promise((resolve) => setTimeout(resolve)));
  expect(alert()).toBeNull();
  expect(engine.connect).toHaveBeenCalledTimes(1);
  expect(host.querySelector("iframe")).not.toBeNull();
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

it("goes to a screen of the page's own once when the rail asks, and leaves what is opened there after", () => {
  act(() => openPageScreen("/issues"));
  act(() => root.render(<ChatClientWorkspace nodeId={null} />));
  const frame = host.querySelector("iframe")!;
  // A page not loaded yet starts there.
  expect(new URL(frame.src).pathname).toBe("/issues");
  const screens = () => said.filter((message) => message.dp === "open").map((message) => message.path);
  said.length = 0;
  act(() => openPageScreen("/pull-requests"));
  expect(screens()).toEqual(["/pull-requests"]);
  // The page went to a chat of its own accord: nothing sends it back.
  act(() => followChat("a"));
  expect(screens()).toEqual(["/pull-requests"]);
  // Asked for again, it goes again; a chat asked for after ends it.
  act(() => openPageScreen("/pull-requests"));
  expect(screens()).toEqual(["/pull-requests", "/pull-requests"]);
  act(() => openChatView("a"));
  expect(screens()).toHaveLength(2);
});
