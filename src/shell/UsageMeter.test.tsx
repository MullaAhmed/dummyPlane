// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { accountsStore } from "@/accounts/store";
import { usageReadStore } from "@/engine/usageRead";
import { tabTo } from "@/components/ui/tabTo";
import { nodesStore } from "@/store/nodes";
import { projectsStore } from "@/store/projects";
import { workspacesStore, type Workspace } from "@/store/workspaces";
import { codexUsageStore } from "@/usage/codexUsage";
import { engineUsageStore, forgetEngineUsage, type EngineReading } from "@/usage/engineUsage";
import { usageStore } from "@/usage/usageStore";
import { UsageMeter } from "./UsageMeter";

vi.mock("@excalidraw/excalidraw", () => ({}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const RESETS = 4102444800;
const limits = (session: number, week: number) => ({ five_hour: { resets_at: RESETS, used_percentage: session }, seven_day: { resets_at: RESETS, used_percentage: week } });
const status = (session: number, week: number) => ({ session_id: "s1", model: { id: "claude-haiku-5-5", display_name: "Haiku 5.5" }, cost: { total_cost_usd: 0.1 }, rate_limits: limits(session, week) });
const chats = (windows: Record<string, number>, checkedAt: number): EngineReading => ({
  instanceId: "claudeAgent",
  home: "",
  login: null,
  windows: Object.entries(windows).map(([id, usedPercent]) => ({ id, label: id, usedPercent, resetsAt: null })),
  checkedAt,
  trouble: null,
});
const codex = (five: number, week: number) => ({
  nodeId: "n1",
  sessionId: "t1",
  planType: "plus",
  primary: { usedPercent: five, windowMinutes: 300, resetsAt: null },
  secondary: { usedPercent: week, windowMinutes: 10080, resetsAt: null },
  tokens: { input: 900, cachedInput: 0, output: 100, reasoning: 0, total: 1000 },
  contextWindow: null,
});
const CANVAS: Workspace = { id: "w1", projectId: "p1", name: "Main", position: 0, pantheon: null, kind: "canvas", folder: null };

let host: HTMLDivElement;
let root: Root;
/** The meter's own width, and what its figures take. */
let room = { has: 1000, needs: 400 };
let resized: (() => void)[] = [];
/** What it takes in a step that shows less. */
let shrinks: Record<string, number> = {};

beforeEach(async () => {
  mockIPC(() => undefined);
  usageStore.setState({ sessions: {}, accountLimits: {}, nodeAccounts: {} });
  codexUsageStore.setState({ plan: null, threads: {} });
  forgetEngineUsage();
  usageReadStore.setState({ answer: null });
  accountsStore.setState({ active: null, profiles: [] });
  projectsStore.setState({ projects: [{ id: "p1", name: "Repo", path: "D:/repo", position: 0, lastOpenedAt: 0, workspaceCount: 1, missing: false, liveAgents: 0 }], activeId: "p1", view: "project" });
  workspacesStore.setState({ projectId: "p1", workspaces: [CANVAS], activeId: "w1", status: "ready" });
  await nodesStore.getState().create("batman", { workspaceId: "w1", kind: "terminal", payload: { title: "Batman", name: "Batman", agent: "claude", cwd: "C:/code", shell: "default", command: "" } });
  room = { has: 1000, needs: 400 };
  resized = [];
  shrinks = {};
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(heard: () => void) {
        resized.push(heard);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => room.has);
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(function (this: HTMLElement) {
    return shrinks[this.dataset.room ?? ""] ?? room.needs;
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <div data-title-columns="">
        <UsageMeter />
      </div>,
    ),
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

const meter = () => host.querySelector<HTMLButtonElement>("[data-usage]")!;
const every = () => meter().querySelector("[data-every]")?.textContent ?? null;
const nearest = () => meter().querySelector("[data-nearest]")?.textContent ?? null;
const terminal = (session: number, week: number, at: number, account?: string) => act(async () => usageStore.getState().apply({ nodeId: "batman", status: status(session, week), ...(account ? { account } : {}) }, at));

it("stands there before anything is known, its name alone, and opens the page", async () => {
  expect(meter().textContent).toBe("Usage");
  expect(meter().querySelector("[data-tone]")).toBeNull();
  await act(async () => meter().click());
  const { workspaces, activeId } = workspacesStore.getState();
  expect(workspaces.find((w) => w.id === activeId)?.kind).toBe("usage");
  expect(meter().getAttribute("aria-current")).toBe("page");
  // Again: the same tab, never a second one.
  await act(async () => meter().click());
  expect(workspacesStore.getState().workspaces.filter((w) => w.kind === "usage")).toHaveLength(1);
});

it("shows what the chats read, with no terminal ever opened, once the person allowed it", async () => {
  await act(async () => engineUsageStore.setState({ readings: [chats({ five_hour: 42, seven_day: 31, seven_day_fable: 18 }, 1_000)] }));
  expect(meter().textContent).toBe("Usage");
  await act(async () => usageReadStore.setState({ answer: "allowed" }));
  expect(every()).toBe("ClaudeSession 42%Week 31%Fable 18%");
});

it("joins chats and terminals: one figure for each window, the newest", async () => {
  await act(async () => usageReadStore.setState({ answer: "allowed" }));
  await terminal(29, 93, 2_000);
  expect(every()).toBe("ClaudeSession 29%Week 93%");
  expect(meter().querySelector('[data-tone="over"]')).not.toBeNull();
  await act(async () => engineUsageStore.setState({ readings: [chats({ five_hour: 12 }, 3_000)] }));
  expect(every()).toBe("ClaudeSession 12%Week 93%");
});

it("draws Codex's plan windows under its own name, once its terminals reported them", async () => {
  await act(async () => codexUsageStore.getState().apply(codex(12.5, 40), 1_000));
  expect(every()).toBe("Codex5 hours 13%Week 40%");
  await terminal(29, 30, 2_000);
  expect(every()).toBe("ClaudeSession 29%Week 30%Codex5 hours 13%Week 40%");
});

it("shows the figure nearest its limit alone in a bar with no room for all, and all of them again in a wider one", async () => {
  await act(async () => codexUsageStore.getState().apply(codex(74, 22), 1_000));
  await terminal(42, 31, 2_000);
  expect(meter().dataset.room).toBe("all");
  expect(nearest()).toBe("Codex5 hours 74%");
  // The search and the tabs give way first and leave it a pixel short: that is no lack of room.
  room = { has: 399, needs: 400 };
  await act(async () => resized.forEach((heard) => heard()));
  expect(meter().dataset.room).toBe("all");
  room = { has: 180, needs: 400 };
  shrinks = { one: 170 };
  await act(async () => resized.forEach((heard) => heard()));
  expect(meter().dataset.room).toBe("one");
  // The smallest window: its percentage alone, its name in the hint and for who hears it.
  room = { has: 90, needs: 400 };
  await act(async () => resized.forEach((heard) => heard()));
  expect(meter().dataset.room).toBe("least");
  room = { has: 500, needs: 400 };
  await act(async () => resized.forEach((heard) => heard()));
  expect(meter().dataset.room).toBe("all");
});

it("shows the new account's use after a /login in an agent, though it is lower and resets earlier", async () => {
  await terminal(29, 93, 1_000, "old");
  expect(every()).toContain("Session 29%");
  // The status line drawn right after the /login still carries the old account's limits: the meter waits.
  await terminal(29, 93, 2_000, "new");
  expect(meter().textContent).not.toContain("29%");
  await terminal(4, 12, 3_000, "new");
  expect(every()).toBe("ClaudeSession 4%Week 12%");
});

it("says that it counts what is used, to who hears it and in its hint, with no native title", async () => {
  await terminal(29, 93, 1_000);
  expect(meter().textContent).toMatch(/^Usage, how much is used:/);
  expect(meter().hasAttribute("title")).toBe(false);
  await act(async () => tabTo(meter()));
  expect(document.querySelector('[role="tooltip"]')?.textContent).toBe("Nearest its limit: Claude, Week, 93% used");
});
