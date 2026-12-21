// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { toast } from "sonner";
import { elsewhereLinksStore, type ElsewhereLink, type LinkEnd } from "@/agents/elsewhere/links";
import { goToPlane } from "@/notifications/go";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore } from "@/store/nodes";
import { projectsStore } from "@/store/projects";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspacesStore } from "@/store/workspaces";
import { workspaceProjectsStore } from "@/store/workspaceProjects";
import { panToShow } from "../arrive";
import { canvasStore, EMPTY_VIEW } from "../canvasStore";
import type { SceneFrame } from "../groups";
import { ElsewhereCards, ElsewhereWires } from "./ElsewhereCards";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));
vi.mock("../arrive", async (importOriginal) => ({ ...(await importOriginal<typeof import("../arrive")>()), panToShow: vi.fn() }));
vi.mock("@/notifications/go", () => ({ goToPlane: vi.fn(() => Promise.resolve()) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const end = (nodeId: string, workspaceId: string, projectId: string, name: string): LinkEnd => ({ nodeId, workspaceId, projectId, name, agent: "claude" });
const link = (more: Partial<ElsewhereLink> = {}): ElsewhereLink => ({
  id: "l1",
  ends: [end("storm", "w1", "web", "Storm"), end("loki", "w3", "api", "Loki")],
  messages: [
    { from: "storm", text: "Which field holds the order total?", at: 1 },
    { from: "loki", text: "total_cents, on /v2/orders.", at: 2 },
  ],
  offsets: {},
  ...more,
});
const links = () => elsewhereLinksStore.getState().links;

let host: HTMLDivElement;
let root: Root;
const card = () => host.querySelector<HTMLElement>("[data-elsewhere-card]")!;
const text = (selector: string) => host.querySelector(selector)?.textContent;
const button = (label: string) => [...card().querySelectorAll("button")].find((b) => b.textContent === label || b.getAttribute("aria-label") === label)!;

beforeAll(async () => {
  mockIPC(() => null);
  projectsStore.setState({ view: "project", activeId: "web", projects: [{ id: "web", name: "example-web" }, { id: "api", name: "example-api" }] as never });
  workspacesStore.setState({ projectId: "web", activeId: "w1", workspaces: [{ id: "w1", projectId: "web", name: "Main", kind: "canvas" }, { id: "w2", projectId: "web", name: "Review", kind: "canvas" }] as never });
  workspaceProjectsStore.setState({ projectOf: { w1: "web", w2: "web", w3: "api" } });
  for (const [id, workspaceId, name] of [["storm", "w1", "Storm"], ["loki", "w3", "Loki"]]) {
    await nodesStore.getState().create(id, { workspaceId, kind: "terminal", payload: { title: "", name, agent: "claude", cwd: "C:/code", shell: "default", command: "" } });
  }
});
beforeEach(async () => {
  elsewhereLinksStore.setState({ links: [link()], loaded: true, gone: new Set() });
  canvasStore.setState({ activeNode: null, view: { ...EMPTY_VIEW, zoom: 0.5 }, frames: [], nodeRects: { storm: { x: 0, y: 0, width: 600, height: 420 } } });
  for (const id of ["storm", "loki"]) terminalStatusStore.getState().set(id, { state: "running" });
  agentActivityStore.setState({ activities: { loki: { activity: "waiting", since: 1 } } });
  vi.mocked(toast.success).mockClear();
  vi.mocked(goToPlane).mockClear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <>
        <ElsewhereCards />
        <ElsewhereWires />
      </>,
    ),
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

it("stands beside its agent with its project, its name, its state and what the two said", () => {
  expect(card().getAttribute("aria-label")).toBe("Loki, linked from example-api");
  expect(text("[data-elsewhere-word]")).toBe("Waiting");
  expect(text("[data-elsewhere-messages]")).toBe("Storm → LokiWhich field holds the order total?Loki → Stormtotal_cents, on /v2/orders.");
  expect(host.querySelectorAll("[data-elsewhere-wire]")).toHaveLength(1);
});

it("is drawn the other way round on the other agent's canvas, from the same link", async () => {
  await act(async () => canvasStore.setState({ nodeRects: { loki: { x: 50, y: 50, width: 600, height: 420 } } }));
  expect(card().getAttribute("aria-label")).toBe("Storm, linked from example-web");
});

it("shows nothing for an agent not on this canvas, nor for one folded away in its group", async () => {
  await act(async () => canvasStore.setState({ frames: [{ id: "g", x: 0, y: 0, width: 700, height: 500, name: "G", group: { role: "general", pantheon: "dc", folded: true }, memberIds: ["storm"] }] as unknown as SceneFrame[] }));
  expect(card()).toBeNull();
  await act(async () => canvasStore.setState({ frames: [], nodeRects: { thor: { x: 0, y: 0, width: 600, height: 420 } } }));
  expect(card()).toBeNull();
  expect(host.querySelector("[data-elsewhere-wire]")).toBeNull();
});

it("goes to the agent's project", async () => {
  await act(async () => button("Open project").click());
  expect(goToPlane).toHaveBeenCalledWith({ projectId: "api", workspaceId: "w3", nodeId: "loki" }, "Loki");
});

it("unlinks both ends from its button, its cross and Delete, and offers the link back", async () => {
  for (const act_ of [() => button("Unlink").click(), () => button("Unlink Loki").click(), () => (card().focus(), card().dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true })))]) {
    const [before] = links();
    await act(async () => void act_());
    expect(links()).toEqual([]);
    expect(card()).toBeNull();
    const [said, options] = vi.mocked(toast.success).mock.lastCall!;
    expect(said).toBe("Unlinked Loki");
    await act(async () => (options as unknown as { action: { onClick: () => void } }).action.onClick());
    expect(links()).toEqual([before]);
  }
});

it("keeps its keys from the canvas, whose Delete takes what is selected there", async () => {
  const onCanvas = vi.fn();
  document.addEventListener("keydown", onCanvas);
  await act(async () => void card().dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true })));
  expect(onCanvas).not.toHaveBeenCalled();
  document.removeEventListener("keydown", onCanvas);
});

it("a press on the wire takes the card, which lights the two", async () => {
  // The layer takes no pointer: its line does, or the press would go through to the canvas.
  expect(host.querySelector<SVGElement>("[data-elsewhere-grab]")!.style.pointerEvents).toBe("stroke");
  await act(async () => void host.querySelector("[data-elsewhere-grab]")!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true })));
  expect(document.activeElement).toBe(card());
  expect(host.querySelector<SVGElement>("[data-elsewhere-wire]")!.dataset.lit).toBe("true");
});

it("is brought into view once, when the user just made the link", async () => {
  vi.mocked(panToShow).mockClear();
  await act(async () => elsewhereLinksStore.setState({ fresh: "l1" }));
  expect(panToShow).toHaveBeenCalledWith({ x: 600 + 96, y: 108, width: 288, height: 204 });
  await act(async () => canvasStore.setState({ nodeRects: { storm: { x: 500, y: 0, width: 600, height: 420 } } }));
  expect(panToShow).toHaveBeenCalledTimes(1);
});

it("follows a drag at the view's zoom, and is kept from its agent's corner", async () => {
  const fire = (type: string, x: number, y: number) => act(async () => void card().dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y })));
  const before = card().style.left;
  await fire("pointerdown", 100, 100);
  await fire("pointermove", 102, 100);
  expect(card().style.left).toBe(before);
  await fire("pointermove", 200, 150);
  expect(card().style.left).toBe(`${parseFloat(before) + 200}px`);
  expect(links()[0].offsets).toEqual({});
  await fire("pointerup", 200, 150);
  expect(links()[0].offsets.storm).toEqual({ dx: parseFloat(before) + 200, dy: 108 + 100 });
  expect(card().style.left).toBe(`${parseFloat(before) + 200}px`);
});

it("says in a word where an agent it cannot reach stands, and what to do", async () => {
  const peer = { ...link().ends[1], nodeId: "thor", workspaceId: "w9" };
  await act(async () => elsewhereLinksStore.setState({ links: [link({ ends: [link().ends[0], peer], messages: [] })] }));
  expect(text("[data-elsewhere-word]")).toBe("Not opened");
  expect(text("[data-elsewhere-hint]")).toBe("Open its project once to message it");
  await act(async () => elsewhereLinksStore.setState({ gone: new Set(["thor"]) }));
  expect(text("[data-elsewhere-word]")).toBe("Closed");
  const { projects } = projectsStore.getState();
  await act(async () => projectsStore.setState({ projects: projects.filter((p) => p.id !== "api") }));
  expect(text("[data-elsewhere-word]")).toBe("Removed");
  expect(button("Open project")).toBeUndefined();
  expect(button("Unlink")).toBeDefined();
  await act(async () => projectsStore.setState({ projects }));
});

it("names the tab of an agent of the same project, and opens it", async () => {
  const peer = { ...link().ends[1], nodeId: "rogue", workspaceId: "w2", projectId: "web", name: "Rogue" };
  await act(async () => elsewhereLinksStore.setState({ links: [link({ ends: [link().ends[0], peer], messages: [] })] }));
  expect(card().getAttribute("aria-label")).toBe("Rogue, linked from Review");
  expect(button("Open tab")).toBeDefined();
});
