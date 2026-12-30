// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canvasStore } from "@/canvas/canvasStore";
import { editPanelStore } from "@/canvas/editPanel";
import { goToAgent } from "@/commands/goToRun";
import { agentActivityStore } from "@/store/agentActivity";
import { fleetDecisionsStore } from "@/store/fleetDecisions";
import { nodesStore, type NodeRecord } from "@/store/nodes";
import { projectsStore } from "@/store/projects";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspacesStore } from "@/store/workspaces";
import { reviewStore } from "@/review/reviewStore";
import { NEW_MISSION } from "@/mission/mission";
import { readSource } from "@/theme/cssBlocks";
import { BOTTOM_GUTTER, BOTTOM_STACK_GAP, COMMAND_BAR_MIN_HEIGHT, coversNotice, LOOPS_ROOM_PROPERTY, WAITING_NOTICE_BOTTOM, WAITING_NOTICE_LEFT, Z } from "./layout";
import { WaitingNotice } from "./WaitingNotice";

vi.mock("@/commands/goToRun", () => ({ goToAgent: vi.fn() }));
vi.mock("@excalidraw/excalidraw", () => ({}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const IDS = ["batman", "cyborg", "robin", "starfire", "shazam"];
const terminal = (workspaceId: string, name: string): NodeRecord => ({
  workspaceId,
  kind: "terminal",
  payload: { title: name, name, agent: "claude", cwd: "C:/code", shell: "default", command: "" },
});

let host: HTMLDivElement;
let root: Root;

const wait = (nodeId: string, since = 0) => act(async () => agentActivityStore.getState().apply({ nodeId, activity: "waiting", since }));
const rows = () => [...host.querySelectorAll("button")].map((b) => b.textContent);
const last = <T,>(list: readonly T[]) => list[list.length - 1];

beforeEach(async () => {
  workspacesStore.setState({
    activeId: "w1",
    workspaces: [
      { id: "w1", projectId: "p1", name: "Workspace 1", position: 0, pantheon: null, kind: "canvas", folder: null },
      { id: "w2", projectId: "p1", name: "Backend", position: 1, pantheon: null, kind: "canvas", folder: null },
    ],
  });
  nodesStore.setState({
    nodes: { batman: terminal("w1", "Batman"), cyborg: terminal("w2", "Cyborg"), robin: terminal("w1", "Robin"), starfire: terminal("w1", "Starfire"), shazam: terminal("w1", "Shazam") },
  });
  terminalStatusStore.setState({ statuses: Object.fromEntries(IDS.map((id) => [id, { state: "running" }])) });
  agentActivityStore.setState({ activities: {} });
  vi.mocked(goToAgent).mockClear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<WaitingNotice />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

describe("WaitingNotice", () => {
  it("shows nothing while nobody waits, its live region already mounted so the first question is announced", () => {
    expect(host.querySelector("section")).toBeNull();
    expect(host.querySelector("[aria-live]")).not.toBeNull();
  });

  it("leaves its words to the bell while an open Edit panel lies over its corner, and comes back after", async () => {
    await wait("batman");
    await act(async () => editPanelStore.setState({ openFor: "robin", overNotice: true }));
    expect(host.querySelector("section")).toBeNull();
    expect(host.textContent).toContain("Batman");
    await act(async () => editPanelStore.setState({ openFor: null, overNotice: false }));
    expect(host.querySelector("section")).not.toBeNull();
  });

  it("is covered by a panel that reaches its place, not by one that ends above it or stands beside it", () => {
    expect(coversNotice({ left: 80, bottom: 628 }, 700)).toBe(true);
    expect(coversNotice({ left: 80, bottom: 380 }, 700)).toBe(false);
    expect(coversNotice({ left: 400, bottom: 628 }, 700)).toBe(false);
  });

  it("appears when an agent starts waiting and disappears when it stops", async () => {
    await wait("batman");
    expect(rows()).toEqual(["Batman is waiting for you"]);
    await act(async () => agentActivityStore.getState().apply({ nodeId: "batman", activity: "working", since: 1 }));
    expect(host.querySelector("section")).toBeNull();
  });

  it("is away under the Chat view, whose bar says who waits, and back on the canvas", async () => {
    await wait("batman");
    await act(async () => root.render(<WaitingNotice away />));
    expect(host.querySelector("section")).toBeNull();
    await act(async () => root.render(<WaitingNotice />));
    expect(rows()).toEqual(["Batman is waiting for you"]);
  });

  it("disappears when the agent's process ends", async () => {
    await wait("batman");
    await act(async () => agentActivityStore.getState().remove("batman"));
    expect(host.querySelector("section")).toBeNull();
  });

  it("clears the tool rail, at any window height", async () => {
    await wait("batman");
    expect(host.querySelector("section")?.style.left).toBe(`${WAITING_NOTICE_LEFT}px`);
    expect(WAITING_NOTICE_LEFT).toBe(70);
  });

  it("stands on the corner's stack, above the loops pill while one shows, and under the work windows", async () => {
    await wait("batman");
    const notice = host.querySelector<HTMLElement>("section")!;
    expect(notice.style.getPropertyValue("--dp-notice-bottom")).toBe(`calc(${WAITING_NOTICE_BOTTOM}px + var(${LOOPS_ROOM_PROPERTY}, 0px))`);
    expect(notice.className).toContain("z-10");
    expect(notice.className).not.toContain("z-30");
  });

  it("names the workspace of an agent that is not on screen", async () => {
    await wait("cyborg");
    expect(rows()).toEqual(["Cyborg is waiting for youBackend"]);
  });

  describe("the preview of the question", () => {
    const ask = (message?: string) => act(async () => agentActivityStore.getState().apply({ nodeId: "batman", activity: "waiting", since: 0, message }));

    it("shows what the agent says it waits for, on two lines at most, never in a native title", async () => {
      await ask("Claude needs your permission to use Bash");
      expect(rows()).toEqual(["Batman is waiting for youClaude needs your permission to use Bash"]);
      const preview = host.querySelector("[data-waiting-notice] .line-clamp-2");
      expect(preview?.textContent).toBe("Claude needs your permission to use Bash");
      expect(host.querySelector("[title]")).toBeNull();
    });

    it("falls back to no preview", async () => {
      await ask(undefined);
      expect(rows()).toEqual(["Batman is waiting for you"]);
      expect(host.querySelector("[data-waiting-notice] .line-clamp-2")).toBeNull();
    });

    it("follows the agent: a new question replaces it, the end of the wait removes it", async () => {
      await ask("First?");
      await ask("Second?");
      expect(rows()).toEqual(["Batman is waiting for youSecond?"]);
      await ask(undefined);
      expect(rows()).toEqual(["Batman is waiting for you"]);
    });

    it("shows a message as plain text, never as markup", async () => {
      const hostile = '<img src=x onerror="alert(1)"><a href="http://x">**click**</a>';
      await ask(hostile);
      expect(host.querySelector("img")).toBeNull();
      expect(host.querySelector("a")).toBeNull();
      expect(host.querySelector("[data-waiting-notice] .line-clamp-2")?.textContent).toBe(hostile);
    });

    it("never turns a message into markup in the source either", () => {
      expect(readSource("shell/WaitingNotice.tsx")).not.toContain("dangerouslySetInnerHTML");
    });
  });

  it("takes the keyboard to the agent on a click", async () => {
    await wait("cyborg");
    await act(async () => host.querySelector("button")!.click());
    expect(goToAgent).toHaveBeenCalledWith(expect.objectContaining({ id: "cyborg", workspaceId: "w2" }));
  });

  it("stacks three agents, the one waiting longest first", async () => {
    await wait("robin", 3);
    await wait("batman", 1);
    await wait("starfire", 2);
    expect(rows()).toEqual(["Batman is waiting for you", "Starfire is waiting for you", "Robin is waiting for you"]);
  });

  it("counts the others past three, and its line goes to the first of them", async () => {
    await wait("batman", 1);
    await wait("starfire", 2);
    await wait("robin", 3);
    await wait("shazam", 4);
    expect(last(rows())).toBe("+ 1 more");
    await wait("cyborg", 5);
    expect(last(rows())).toBe("+ 2 more");
    await act(async () => last([...host.querySelectorAll("button")]).click());
    expect(goToAgent).toHaveBeenCalledWith(expect.objectContaining({ id: "shazam" }));
  });

  it("speaks English", async () => {
    await wait("batman", 1);
    expect(rows()).toEqual(["Batman is waiting for you"]);
    expect(host.querySelector("section")?.getAttribute("aria-label")).toBe("Agents waiting for your answer");
    for (const [id, since] of [["starfire", 2], ["robin", 3], ["shazam", 4]] as const) await wait(id, since);
    expect(last(rows())).toBe("+ 1 more");
  });
});

describe("a Fleet's decision, which its panel asks", () => {
  const fleet: NodeRecord = { workspaceId: "w1", kind: "fleet", payload: { name: "Fleet", session: { ...terminal("w1", "Fleet").payload, role: "orchestrator" } } as never };
  let view = { scrollX: 100, scrollY: 200, zoom: { value: 1 }, width: 1440, height: 900 };
  /** The Fleet's place in the view: its foot in sight, or far away. */
  const place = (at: "inSight" | "away") =>
    act(async () => {
      view = { ...view, ...(at === "inSight" ? { scrollX: 100, scrollY: 200 } : { scrollX: 3000, scrollY: 3000 }) };
      canvasStore.setState({ api: { getSceneElements: () => [{ id: "chef", x: 0, y: 0, width: 600, height: 500, isDeleted: false }], getAppState: () => view } as never });
    });
  const decide = () => act(async () => fleetDecisionsStore.setState({ decisions: { chef: { kind: "plan", since: 0 } } }));

  beforeEach(async () => {
    projectsStore.setState({ view: "project" });
    await act(async () => {
      nodesStore.setState((s) => ({ nodes: { ...s.nodes, chef: fleet } }));
      terminalStatusStore.setState((s) => ({ statuses: { ...s.statuses, chef: { state: "running" } } }));
    });
  });

  afterEach(async () => {
    await act(async () => fleetDecisionsStore.setState({ decisions: {} }));
    canvasStore.setState({ api: null });
  });

  it("is not listed while its panel is in view, and comes back as the panel leaves it", async () => {
    await place("inSight");
    await decide();
    expect(host.querySelector("section")).toBeNull();
    await place("away");
    expect(rows()).toEqual(["Fleet has a plan for you"]);
    await place("inSight");
    expect(host.querySelector("section")).toBeNull();
  });

  it("lists a blocked member by its question, and not while its Fleet's panel, which asks it, is in view (audit 3 F-66)", async () => {
    const member = { nodeId: "robin", name: "Robin", task: "Tests", budgetMin: 20, linked: false, branch: "b", worktree: "w", sentAt: 0, report: { summary: "Which codes?", status: "bloque" as const, at: 3 } };
    await act(async () => {
      nodesStore.setState((s) => ({
        nodes: { ...s.nodes, chef: { ...fleet, payload: { ...fleet.payload, mission: { ...NEW_MISSION, state: "en_cours" as const, members: [member] } } } as NodeRecord },
      }));
      agentActivityStore.getState().apply({ nodeId: "robin", activity: "idle", since: 1 });
      fleetDecisionsStore.setState({ decisions: { robin: { kind: "blocked", since: 3, message: "Which codes?" } } });
    });
    await place("away");
    expect(rows()).toEqual(["Robin is blockedWhich codes?"]);
    await place("inSight");
    expect(host.querySelector("section")).toBeNull();
  });

  it("leaves the other agents listed, and counts none of the one in view", async () => {
    await place("inSight");
    await decide();
    await wait("batman", 1);
    await wait("starfire", 2);
    await wait("robin", 3);
    expect(rows()).toEqual(["Batman is waiting for you", "Starfire is waiting for you", "Robin is waiting for you"]);
  });

  it("is listed while another workspace is on screen", async () => {
    await place("inSight");
    await decide();
    await act(async () => workspacesStore.setState({ activeId: "w2" }));
    expect(rows()).toHaveLength(1);
  });

  it("keeps a Fleet's own question listed: it is asked in its terminal, not in the panel", async () => {
    await place("inSight");
    await wait("chef");
    expect(rows()).toEqual(["Fleet is waiting for you"]);
  });
});

it("rises above the command band where the bar reaches its column, and moves only its bottom", () => {
  const source = readSource("shell/WaitingNotice.tsx");
  expect(source).toContain("max-[1340px]:bottom-(--dp-notice-bottom-narrow)");
  expect(source).toContain("var(--dp-bottom-band,");
  expect(readSource("shell/ProjectView.tsx")).toContain('setProperty("--dp-bottom-band"');
});

it("stands above the command band even when the bar has grown, below 1,340 px", async () => {
  await wait("batman");
  const narrow = host.querySelector<HTMLElement>("section")!.style.getPropertyValue("--dp-notice-bottom-narrow");
  // One gap clear of the band, never lower than the stack: the larger of the two.
  expect(narrow).toBe(
    `max(calc(${WAITING_NOTICE_BOTTOM}px + var(${LOOPS_ROOM_PROPERTY}, 0px)), calc(var(--dp-bottom-band, ${COMMAND_BAR_MIN_HEIGHT}px) + ${BOTTOM_GUTTER + BOTTOM_STACK_GAP}px))`,
  );
});

it("leaves its words to the bell while a work window covers its corner, below about 1,320 px, and is back when it closes", async () => {
  const width = window.innerWidth;
  await wait("batman");
  const notice = () => host.querySelector<HTMLElement>("[data-waiting-notice]");
  await act(async () => {
    Object.assign(window, { innerWidth: 1440 });
    window.dispatchEvent(new Event("resize"));
    reviewStore.setState({ nodeId: "batman" });
  });
  // At 1440 the window ends right of the notice's column: nothing covers it.
  expect(notice()).not.toBeNull();
  await act(async () => {
    Object.assign(window, { innerWidth: 960 });
    window.dispatchEvent(new Event("resize"));
  });
  expect(notice()).toBeNull();
  expect(host.querySelector("[aria-live] .sr-only")?.textContent).toBe("Batman is waiting for you");
  await act(async () => reviewStore.setState({ nodeId: null }));
  expect(notice()).not.toBeNull();
  Object.assign(window, { innerWidth: width });
});

// The rig's pictures show both; these hold the two rules they rest on.
it("is a pane like the rest, no solid ground of its own, and stands under the Edit panel where they meet", () => {
  const css = readSource("index.css");
  expect(css).not.toMatch(/:root\[data-palette\] \[data-waiting-notice\] \{/);
  // It lies over agents' words, as a menu does: the pane in Expressive, its opaque reading in Calm.
  // An output's tab is a docked page (z 20): the notice stands over it.
  expect(css).toMatch(/\[data-docked=""\] \[data-waiting-notice\] \{\s*z-index: 21;/);
  expect(css).toMatch(/\[data-agents-panel\],\s*\[data-waiting-notice\],\s*\[data-resume-card\]\s*\) \{\s*--dp-surface: var\(--dp-glass-over\);/);
  expect(readSource("shell/WaitingNotice.tsx")).toMatch(/data-waiting-notice[\s\S]{0,200}className="dp-glass-strong /);
  const layer = Number(/\[data-selection-panel\] \{\s*z-index: (\d+);/.exec(css)?.[1]);
  expect(layer).toBeGreaterThan(Z.canvas);
  expect(layer).toBeLessThan(Z.window);
});
