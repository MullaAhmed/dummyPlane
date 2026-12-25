// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ExcalidrawEmbeddableElement, NonDeleted } from "@excalidraw/excalidraw/element/types";
import { signalArrival } from "@/canvas/arrivalSignal";
import { canvasStore } from "@/canvas/canvasStore";
import { readSource } from "@/theme/cssBlocks";
import { keepTerminalWheel, type WheelTerminal } from "../terminal/terminalWheel";
import { agentActivityStore, type AgentActivity } from "@/store/agentActivity";
import { agentRamStore } from "@/store/agentRam";
import { deciderWaitsStore } from "@/store/deciderWaits";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore, type TerminalStatus } from "@/store/terminalStatus";
import type { TerminalPayload } from "@/nodes/types";
import { NodeHost } from "../NodeHost";

vi.mock("@excalidraw/excalidraw", () => ({}));
// The node under the card: what matters is that it stays mounted.
vi.mock("../terminal/TerminalNode", () => ({
  TerminalNode: ({ nodeId }: { nodeId: string }) => (
    <div data-shown={nodeId}>
      <textarea />
    </div>
  ),
}));
vi.mock("../fleet/FleetNode", () => ({ FleetNode: () => <div data-shown="fleet" /> }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const element = { id: "a", type: "embeddable", customData: { kind: "terminal" } } as unknown as NonDeleted<ExcalidrawEmbeddableElement>;
const zoom = (value: number) => canvasStore.setState((s) => ({ view: { ...s.view, zoom: value } }));
const GB = 1024 ** 3;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  canvasStore.setState({ frames: [] });
  zoom(0.35);
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  zoom(1);
  nodesStore.setState({ nodes: {} });
  terminalStatusStore.setState({ statuses: {} });
  agentActivityStore.setState({ activities: {} });
  deciderWaitsStore.setState({ autonomous: {}, released: {} });
  agentRamStore.setState({ shown: {}, bytes: {} });
});

/** Agent "a", as a story of it would seed it, then drawn. */
async function card(payload: Partial<TerminalPayload> = {}, status: TerminalStatus = { state: "running" }, activity?: AgentActivity, bytes?: number) {
  nodesStore.setState({ nodes: { a: { workspaceId: "w", kind: "terminal", payload: { title: "Sign-in endpoints", name: "Thor", agent: "claude", cwd: "C:/x", shell: "default", command: "", ...payload } } } });
  terminalStatusStore.setState({ statuses: { a: status } });
  if (activity) agentActivityStore.setState({ activities: { a: activity } });
  if (bytes) agentRamStore.getState().apply([{ nodeId: "a", bytes }]);
  await act(async () => root.render(<NodeHost element={element} />));
}

const far = () => host.querySelector<HTMLElement>("[data-far-card='a']");
const matter = () => far()!.querySelector<HTMLElement>("[data-far-matter]");
const foot = () => far()!.querySelector("[data-far-foot]")!.textContent;

it("draws the card over the node below 45 %, the node still mounted under it, and none close by", async () => {
  await card({}, { state: "running" }, { activity: "working", since: Date.now() - 7 * 60_000 }, 1.9 * GB);
  expect(far()).not.toBeNull();
  expect(host.querySelector("[data-shown='a']")).not.toBeNull();
  // A sibling of the node, which the stylesheet hides under it (index.css).
  expect(far()!.parentElement).toBe(host.querySelector("[data-node-id='a']"));
  expect(far()!.textContent).toContain("Thor");
  expect(far()!.textContent).toContain("Claude");
  expect(far()!.querySelector("[data-far-ram]")!.textContent).toBe("1.9 GB");
  expect(foot()).toBe("Working· 7 min");
  await act(async () => zoom(0.47));
  expect(far()).not.toBeNull();
  await act(async () => zoom(1));
  expect(far()).toBeNull();
  expect(host.querySelector("[data-shown='a']")).not.toBeNull();
});

it("says what it asks in a wait-edged box, its edge the wait colour", async () => {
  await card({}, { state: "running" }, { activity: "waiting", since: Date.now(), message: "Run the migration on the staging database?" });
  expect(matter()!.dataset.farMatter).toBe("wait");
  expect(matter()!.textContent).toBe("Run the migration on the staging database?");
  expect(far()!.style.borderColor).toBe("var(--dp-wait)");
  expect(foot()).toContain("Waiting");
});

it("says why it failed in a danger-edged box", async () => {
  await card({ lastReport: { status: "failed", summary: "Exit code 1: the sign-in page never loads" } }, { state: "running" }, { activity: "idle", since: Date.now() });
  expect(matter()!.dataset.farMatter).toBe("danger");
  expect(matter()!.textContent).toBe("Exit code 1: the sign-in page never loads");
  expect(far()!.style.borderColor).toBe("var(--dp-danger)");
});

it("says the Decider's question quietly, the edge a hairline", async () => {
  deciderWaitsStore.setState({ autonomous: { a: true } });
  await card({ autonomous: true }, { state: "running" }, { activity: "waiting", since: Date.now(), message: "Only src/?" });
  expect(matter()!.dataset.farMatter).toBe("quiet");
  expect(far()!.style.borderColor).toBe("var(--dp-line)");
  expect(foot()).toContain("With the Decider");
});

it("says its report's line at rest, over 4 GB with a triangle and the words", async () => {
  await card({ lastReport: { status: "done", summary: "Docs check: 4 links fixed\nand more" } }, { state: "running" }, { activity: "idle", since: Date.now() }, 4.6 * GB);
  expect(matter()!.dataset.farMatter).toBe("line");
  expect(matter()!.textContent).toBe("Docs check: 4 links fixed");
  expect(far()!.querySelector("[data-far-ram] svg.lucide-triangle-alert")).not.toBeNull();
  expect(far()!.textContent).toContain("A lot for one agent");
});

it("has no memory figure for a chat the engine runs, and none for a process that does not run", async () => {
  await card({ engine: { threadId: "th-1", model: "claude-opus-5-6" } }, { state: "running" }, { activity: "working", since: Date.now() }, 2 * GB);
  expect(far()!.querySelector("[data-far-ram]")).toBeNull();
  await act(async () => terminalStatusStore.setState({ statuses: { a: { state: "stopped" } } }));
  expect(foot()).toContain("Stopped");
});

it("leaves a minimized terminal its own card, and a folded group nothing", async () => {
  await card({ minimized: true });
  expect(far()).toBeNull();
  // Not marked covered either: the stylesheet would hide the card it has.
  expect(host.querySelector("[data-covered]")).toBeNull();
  await act(async () => root.unmount());
  root = createRoot(host);
  canvasStore.setState({ frames: [{ id: "g", name: "G", x: 0, y: 0, width: 1, height: 1, group: { role: "general", pantheon: "greek", folded: true }, memberIds: ["a"] }] as never });
  await card();
  expect(far()).toBeNull();
});

it("gives the keyboard back to a terminal typed in when the zoom went out, unless a press took it", async () => {
  document.body.append(host);
  zoom(1);
  await card();
  const field = host.querySelector("textarea")!;
  field.focus();
  await act(async () => zoom(0.35));
  // Unseen, it has no keyboard, and is given none meanwhile: nobody types into what they cannot see.
  expect(document.activeElement).toBe(document.body);
  field.focus();
  expect(document.activeElement).toBe(document.body);
  await act(async () => zoom(1));
  expect(document.activeElement).toBe(field);
  await act(async () => zoom(0.35));
  document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  await act(async () => zoom(1));
  expect(document.activeElement).not.toBe(field);
  host.remove();
});

it("keeps what it covers out of the Tab order, the active node's too, and gives it back", async () => {
  canvasStore.setState({ activeNode: "a" });
  await card();
  const field = host.querySelector("textarea")!;
  expect(field.tabIndex).toBe(-1);
  await act(async () => zoom(1));
  expect(field.tabIndex).toBe(0);
  canvasStore.setState({ activeNode: null });
});

it("leaves what it covers to no screen reader while it is there, and hands it back whole", async () => {
  await card();
  const under = host.querySelector("[data-shown='a']")!;
  expect(under.getAttribute("aria-hidden")).toBe("true");
  expect(far()!.hasAttribute("aria-hidden")).toBe(false);
  await act(async () => zoom(1));
  expect(far()).toBeNull();
  expect(host.contains(under)).toBe(true);
  expect(under.hasAttribute("aria-hidden")).toBe(false);
});

it("flashes on the card when its agent arrives, as the node's own ring is unseen", async () => {
  await card();
  expect(far()!.querySelector("[data-arrival]")).toBeNull();
  await act(async () => signalArrival("a"));
  expect(far()!.querySelector("[data-arrival]")).not.toBeNull();
});

// Every element inherits visibility, and :not() names all of them: either way each conversation in sight was styled anew,
// about 9,000 elements in one frame, as the zoom crossed the line. Under opacity the pointer still finds what is there.
it("hides what it covers by a property nothing inherits, on the two nodes that have a card, and gives its controls no press", () => {
  const [, covered, body] = /\[data-node-id\]\[data-covered\] > ([^{]*) \{([^}]*)\}/.exec(readSource("index.css"))!;
  expect(covered).toBe(":is([data-terminal], [data-fleet])");
  expect(body.trim()).toBe("opacity: 0 !important;");
  expect(readSource("theme/excalidraw.css")).toMatch(/\[data-live-controls\]\s+\.excalidraw__embeddable-container\s+\[data-node-id\]:not\(\[data-covered\]\)\s+\[data-node-chrome\]/);
});

it("leaves the wheel to the canvas: a terminal under its card never scrolls unseen, and the active node's card hands it on", async () => {
  const canvas = document.createElement("canvas");
  canvas.className = "excalidraw__canvas interactive";
  const container = document.createElement("div");
  container.className = "excalidraw";
  container.append(canvas, host);
  document.body.append(container);
  const taken = vi.fn();
  canvas.addEventListener("wheel", taken);
  await card();
  const body = host.querySelector<HTMLElement>("[data-shown='a']")!;
  body.getBoundingClientRect = () => ({ width: 100, height: 100, left: 0, top: 0, right: 100, bottom: 100 }) as DOMRect;
  const scrollLines = vi.fn();
  const term = { scrollLines, rows: 30, element: undefined, buffer: { active: { type: "normal" } }, modes: { mouseTrackingMode: "none" } } as unknown as WheelTerminal;
  const stop = keepTerminalWheel(body, container, () => term);
  const wheel = (on: Element) => on.dispatchEvent(new WheelEvent("wheel", { deltaY: 120, clientX: 50, clientY: 50, bubbles: true, cancelable: true }));
  // Over an inactive node the wheel lands on the canvas: it stays there.
  wheel(canvas);
  expect(scrollLines).not.toHaveBeenCalled();
  expect(taken).toHaveBeenCalledTimes(1);
  // Over the active one it lands on the card, which hands it on.
  wheel(far()!);
  expect(taken).toHaveBeenCalledTimes(2);
  expect(scrollLines).not.toHaveBeenCalled();
  stop();
  container.remove();
});

it("draws a Fleet's card: its name, its CLI, its task, and the word its pill reads", async () => {
  const fleet = { id: "a", type: "embeddable", customData: { kind: "orchestrator" } } as unknown as NonDeleted<ExcalidrawEmbeddableElement>;
  nodesStore.setState({ nodes: { a: { workspaceId: "w", kind: "fleet", payload: { name: "Avengers", mission: { state: "en_cours", maxAgents: 3, task: "Rework sign-in\nand its tests", members: [] } } } } } as never);
  terminalStatusStore.setState({ statuses: { a: { state: "running" } } });
  await act(async () => root.render(<NodeHost element={fleet} />));
  expect(host.querySelector("[data-far-name]")!.textContent).toBe("Avengers");
  expect(far()!.querySelector("svg.lucide-network")).not.toBeNull();
  expect(far()!.textContent).toContain("Claude");
  expect(far()!.textContent).toContain("Rework sign-in");
  expect(far()!.textContent).not.toContain("and its tests");
  expect(foot()).toContain("In progress");
  expect(host.querySelector("[data-shown='fleet']")).not.toBeNull();
});

it("says Blocked in a word on the smallest card, where a colour alone would not say what, and nothing when all is well", async () => {
  await card({ lastReport: { status: "blocked", summary: "**What I need:** may I run `0042`?" } }, { state: "running" }, { activity: "idle", since: Date.now() });
  const word = () => far()!.querySelector("[data-far-word]");
  // Where there is room for its reason, that reads as words, without its Markdown marks.
  expect(matter()!.textContent).toBe("What I need: may I run 0042?");
  expect(word()!.textContent).toBe("Blocked");
  expect(word()!.className).toContain("text-dp-wait");
  // Only drawn small, and only where one more line fits.
  expect(word()!.className.split(" ")).toContain("hidden");
  expect(word()!.className).toContain("_and_(height>=52px)]:block");
  await act(async () => nodesStore.getState().update("a", { lastReport: undefined }));
  expect(word()).toBeNull();
});
