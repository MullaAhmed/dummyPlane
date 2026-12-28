// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canvasStore } from "@/canvas/canvasStore";
import { NotificationsButton } from "@/notifications/NotificationPanel";
import { notificationsStore } from "@/notifications/store";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore } from "@/store/nodes";
import { projectsStore } from "@/store/projects";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspacesStore } from "@/store/workspaces";
import { askInSight } from "./askInSight";
import { WaitingNotice } from "./WaitingNotice";

vi.mock("@excalidraw/excalidraw", () => ({}));
const screen = vi.hoisted(() => ({ buffer: null as { active: { viewportY: number; baseY: number } } | null }));
vi.mock("@/nodes/terminal/registry", async (original) => ({ ...(await original<typeof import("@/nodes/terminal/registry")>()), xtermOf: () => (screen.buffer ? screen : undefined) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const rect = (left: number, top: number, width: number, height: number) => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;

let host: HTMLDivElement;
let root: Root;
/** What lies over the canvas at every point looked at, topmost first. */
let over: Element[];

/** A card on the canvas with its question drawn in it, 200 px in from the corner. */
function card(id: string, box = rect(200, 200, 400, 120)): HTMLElement {
  const node = document.createElement("div");
  node.dataset.nodeId = id;
  node.innerHTML = '<div><div data-ask="command">Run it?</div></div>';
  document.querySelector("[data-canvas-view]")!.append(node);
  const ask = node.querySelector<HTMLElement>("[data-ask]")!;
  ask.getBoundingClientRect = () => box;
  ask.checkVisibility = () => true;
  return ask;
}

const element = (html: string) => {
  const holder = document.createElement("div");
  holder.innerHTML = html;
  document.body.append(holder);
  return holder.firstElementChild!;
};

beforeEach(() => {
  Object.assign(window, { innerWidth: 1600, innerHeight: 960 });
  document.body.innerHTML = '<div data-canvas-view=""><canvas></canvas></div>';
  over = [];
  document.elementsFromPoint = () => [...over, document.querySelector("canvas")!, document.querySelector("[data-canvas-view]")!, document.body];
  canvasStore.setState({ api: { getSceneElements: () => [{ id: "a" }, { id: "b" }], getAppState: () => ({}) } as never, nodeRects: { a: { x: 100, y: 0, width: 600, height: 400 } } });
  canvasStore.setState((s) => ({ view: { ...s.view, scrollX: 0, scrollY: 0, zoom: 1 } }));
});

describe("askInSight", () => {
  it("is a question that stands whole on the canvas", () => {
    card("a");
    expect(askInSight("a")).toBe(true);
  });

  it.each<[string, () => unknown]>([
    ["its card is not on the canvas on screen: another tab, a folded group", () => undefined],
    ["its card is minimized, and draws no question", () => card("a").remove()],
    ["its card is seen from afar: what is under it is hidden", () => (card("a").checkVisibility = () => false)],
    ["it runs past the window's right edge", () => card("a", rect(1300, 200, 400, 120))],
    ["it runs under the window's foot", () => card("a", rect(200, 900, 400, 120))],
    ["it is scrolled above the window", () => card("a", rect(200, -60, 400, 120))],
    ["a panel lies over it", () => (card("a"), over.push(element("<aside data-agents-panel></aside>")))],
    ["a dialog stands over it", () => (card("a"), over.push(element('<div role="dialog"></div>')))],
    ["another node is drawn over it", () => {
      card("a");
      card("b");
      canvasStore.setState((s) => ({ nodeRects: { ...s.nodeRects, b: { x: 400, y: 100, width: 600, height: 400 } } }));
    }],
  ])("is not when %s", (_why, set) => {
    set();
    expect(askInSight("a")).toBe(false);
  });

  it("reads a terminal's question at the end of its screen: scrolled up, it is out of sight", () => {
    const ask = card("a");
    ask.removeAttribute("data-ask");
    ask.className = "xterm-screen";
    screen.buffer = { active: { viewportY: 40, baseY: 40 } };
    expect(askInSight("a")).toBe(true);
    screen.buffer = { active: { viewportY: 12, baseY: 40 } };
    expect(askInSight("a")).toBe(false);
    screen.buffer = null;
  });

  it("looks through a dialog's veil and a hint, and at the notice only when asked", () => {
    card("a");
    over.push(element('<div data-slot="dialog-overlay"></div>'), element('<div data-slot="tooltip-content"></div>'));
    expect(askInSight("a")).toBe(true);
    over.push(element("<section data-waiting-notice></section>"));
    expect(askInSight("a")).toBe(true);
    expect(askInSight("a", true)).toBe(false);
  });
});

describe("one voice on screen", () => {
  const notice = () => [...host.querySelectorAll("[data-waiting-notice] button")].map((b) => b.textContent);
  const bell = () => host.querySelector("[data-bell-waiting]")?.getAttribute("aria-label") ?? null;
  const show = (activeId: string) => act(async () => workspacesStore.setState({ activeId }));

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    projectsStore.setState({ view: "project", activeId: "p1", projects: [] });
    const tab = (id: string, kind: string) => ({ id, projectId: "p1", name: id, position: 0, pantheon: null, kind, folder: null });
    workspacesStore.setState({ projectId: "p1", activeId: "w1", workspaces: [tab("w1", "canvas"), tab("s", "settings"), tab("m", "notes")] } as never);
    const agent = (name: string) => ({ workspaceId: "w1", kind: "terminal", payload: { title: "", name, agent: "claude", cwd: "", shell: "default", command: "" } });
    nodesStore.setState({ nodes: { a: agent("Batman"), b: agent("Robin") } } as never);
    terminalStatusStore.setState({ statuses: { a: { state: "running" }, b: { state: "running" } } });
    notificationsStore.setState({ entries: [] });
    agentActivityStore.setState({ activities: { a: { activity: "waiting", since: 1 } } } as never);
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    vi.useRealTimers();
    agentActivityStore.setState({ activities: {} });
    canvasStore.setState({ api: null, nodeRects: {} });
  });
  const render = () => act(async () => root.render(<><WaitingNotice /><NotificationsButton /></>));

  it("lets the card speak while its question shows, and lists the agent as soon as a panel covers it", async () => {
    card("a");
    await render();
    expect([notice(), bell()]).toEqual([[], null]);
    over.push(element("<aside></aside>"));
    await act(async () => vi.advanceTimersByTimeAsync(800));
    expect([notice(), bell()]).toEqual([["Batman is waiting for you"], null]);
  });

  it("moves to the bell on Settings and Memory, listing who waits even with their notifications cleared, and back", async () => {
    await render();
    expect([notice(), bell()]).toEqual([["Batman is waiting for you"], null]);
    for (const page of ["s", "m"]) {
      await show(page);
      expect([notice(), bell()]).toEqual([[], "Notifications, 1 agent is waiting for you"]);
      expect(host.querySelector("[aria-live] .sr-only")?.textContent).toBe("Batman is waiting for you");
    }
    await act(async () => host.querySelector<HTMLElement>("[data-bell-waiting]")!.click());
    expect(document.querySelector('[data-section="needs"]')?.textContent).toContain("Batman is waiting for you");
    await show("w1");
    expect([notice(), bell()]).toEqual([["Batman is waiting for you"], null]);
  });

  describe("gives way to the bell where the notice would lie", () => {
    const BELL = "Notifications, 1 agent is waiting for you";
    const at = (selector: string, box: DOMRect) => {
      const element = document.querySelector<HTMLElement>(selector)!;
      element.getBoundingClientRect = () => box;
      element.checkVisibility = () => true;
    };
    /** Its foot 100 px over the window's, at the left of the canvas. */
    const standing = () => at("[data-notice-place]", rect(70, 860, 260, 0));
    const pass = () => act(async () => vi.advanceTimersByTimeAsync(800));

    it("over the card of the agent it speaks of, whose question is out of sight, and comes back once that card is away", async () => {
      card("a", rect(80, 900, 400, 120));
      await render();
      standing();
      at('[data-node-id="a"]', rect(60, 700, 480, 400));
      await pass();
      expect([notice(), bell()]).toEqual([[], BELL]);
      expect(host.querySelector("[aria-live] .sr-only")?.textContent).toBe("Batman is waiting for you");
      at('[data-node-id="a"]', rect(600, 700, 480, 400));
      await pass();
      expect([notice(), bell()]).toEqual([["Batman is waiting for you"], null]);
    });

    it("over another card's answers, which stay in sight and are not said twice", async () => {
      card("a", rect(80, 760, 400, 80));
      await act(async () => agentActivityStore.setState({ activities: { a: { activity: "waiting", since: 1 }, b: { activity: "waiting", since: 2 } } } as never));
      await render();
      standing();
      at('[data-node-id="a"]', rect(60, 500, 480, 400));
      await pass();
      expect([notice(), bell()]).toEqual([[], BELL]);
      expect(host.querySelector("[aria-live] .sr-only")?.textContent).toBe("Robin is waiting for you");
    });

    it("not over a card that asks nothing, nor beside one that does", async () => {
      card("a", rect(600, 760, 400, 80));
      card("c").remove();
      await act(async () => agentActivityStore.setState({ activities: { b: { activity: "waiting", since: 2 } } } as never));
      await render();
      standing();
      await pass();
      expect([notice(), bell()]).toEqual([["Robin is waiting for you"], null]);
    });
  });

  it("lists one the notice itself lies over, while another keeps the notice up; alone, its card speaks", async () => {
    card("a");
    await act(async () => agentActivityStore.setState({ activities: { a: { activity: "waiting", since: 1 }, b: { activity: "waiting", since: 2 } } } as never));
    await render();
    over.push(host.querySelector("[data-waiting-notice]")!);
    await act(async () => vi.advanceTimersByTimeAsync(800));
    expect(notice()).toEqual(["Batman is waiting for you", "Robin is waiting for you"]);
    await act(async () => agentActivityStore.setState({ activities: { a: { activity: "waiting", since: 1 } } } as never));
    await act(async () => vi.advanceTimersByTimeAsync(800));
    expect(notice()).toEqual([]);
  });
});
