// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { openUrl } from "@tauri-apps/plugin-opener";
import { presetsKey } from "@/agentPresets/types";
import { agentsStore } from "@/agents/agentsStore";
import { setHourFormat } from "@/i18n/format";
import { openMemory } from "@/memory/memoryStore";
import { goToPlane } from "@/notifications/go";
import { AGENT_IDS } from "@/ipc/pty";
import type { Project } from "@/ipc/db";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore } from "@/store/nodes";
import { projectsStore } from "@/store/projects";
import { terminalStatusStore } from "@/store/terminalStatus";
import { usageStore } from "@/usage/usageStore";
import { workspaceProjectsStore } from "@/store/workspaceProjects";
import { HomeScreen } from "./HomeScreen";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(() => Promise.resolve()) }));
vi.mock("@/memory/memoryStore", () => ({ openMemory: vi.fn() }));
vi.mock("@/notifications/go", () => ({ goToPlane: vi.fn(() => Promise.resolve()), openNotification: vi.fn(() => Promise.resolve()) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const project: Project = { id: "p1", name: "api", path: "C:/code/api", position: 0, lastOpenedAt: 1, workspaceCount: 1, missing: false, liveAgents: 1, liveAgentIds: ["t-thor"] };

let projects: Project[];
let settings: Record<string, unknown>;
let git: string | null;
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  // The clock's shape is the person's own: these read a 24-hour one.
  setHourFormat("24-hour");
  projects = [project];
  settings = {};
  git = "git version 2.47.0";
  agentsStore.setState({ agents: [], shells: [], loaded: false });
  mockWindows("main");
  mockIPC(
    (cmd, args) => {
      if (cmd === "list_projects") return projects;
      if (cmd === "list_agents") return AGENT_IDS.map((id) => ({ id, available: id === "claude" }));
      if (cmd === "list_shells") return [];
      if (cmd === "diagnostics") return { git };
      if (cmd === "get_setting") return settings[(args as { key: string }).key] ?? null;
      if (cmd === "projects_of_nodes") return {};
      if (cmd === "plugin:window|is_maximized") return false;
    },
    { shouldMockEvents: true },
  );
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  vi.useRealTimers();
  await act(async () => root.unmount());
  host.remove();
  clearMocks();
  nodesStore.setState({ nodes: {} });
  terminalStatusStore.setState({ statuses: {} });
  agentActivityStore.setState({ activities: {} });
  workspaceProjectsStore.setState({ projectOf: {} });
  projectsStore.setState({ projects: [] });
});

const render = () => act(async () => root.render(<HomeScreen />));
const card = (name: string) => host.querySelector<HTMLElement>(`[data-home-card="${name}"]`);
const steps = () => [...card("set-up")!.querySelectorAll<HTMLElement>("li[data-step]")].map((li) => [li.dataset.step, li.dataset.done]);

function waitingThor() {
  nodesStore.setState({ nodes: { "t-thor": { workspaceId: "w1", kind: "terminal", payload: { title: "Thor", name: "Thor", agent: "claude", cwd: "C:/code/api", shell: "default", command: "" } } } });
  terminalStatusStore.setState({ statuses: { "t-thor": { state: "running" } } });
  agentActivityStore.setState({ activities: { "t-thor": { activity: "waiting", since: Date.now() - 120_000 } } });
  workspaceProjectsStore.setState({ projectOf: { w1: "p1" } });
}

it("shows nothing but the projects on a quiet machine with every step done", async () => {
  projects = [{ ...project, liveAgents: 0, liveAgentIds: [] }];
  settings = { "memory.instructions": "Be brief", [presetsKey("p1")]: { presets: [{ id: "a", name: "Reviewer", agent: "claude" }] } };
  await render();
  expect(host.querySelector("[data-project-card]")).not.toBeNull();
  expect(host.querySelector("[data-home-card]")).toBeNull();
  expect(host.querySelector("[data-home-status]")).toBeNull();
});

it("lists the steps left, counts them, and takes each to where the app already does it", async () => {
  git = null;
  await render();
  expect(steps()).toEqual([
    ["agent", "true"],
    ["git", "false"],
    ["project", "true"],
    ["instructions", "false"],
    ["preset", "false"],
  ]);
  expect(card("set-up")!.textContent).toContain("2 of 5");
  await act(async () => card("set-up")!.querySelector<HTMLElement>("[data-act='git']")!.click());
  expect(openUrl).toHaveBeenCalledWith("https://git-scm.com/download/win");
  // Instructions are a project's page: the last project opens first.
  const open = vi.spyOn(projectsStore.getState(), "open").mockResolvedValue();
  await act(async () => card("set-up")!.querySelector<HTMLElement>("[data-act='instructions']")!.click());
  expect(open).toHaveBeenCalledWith("p1");
  expect(openMemory).toHaveBeenCalledWith("instructions");
  open.mockRestore();
});

const title = () => host.querySelector("[data-home-title]")!.textContent;
const rows = () => [...card("needs-you")!.querySelectorAll<HTMLElement>("li[data-agent]")];
const terminal = (name: string, more: object = {}) => ({ workspaceId: "w1", kind: "terminal" as const, payload: { title: `Task of ${name}`, name, agent: "claude" as const, cwd: "C:/code/api", shell: "default" as const, command: "", ...more } });

/** Thor waits for two minutes, Hela for five, Loki failed an hour ago, Sif works. */
function team() {
  projects = [{ ...project, liveAgents: 4, liveAgentIds: ["t-thor", "t-hela", "t-loki", "t-sif"] }];
  nodesStore.setState({ nodes: { "t-thor": terminal("Thor"), "t-hela": terminal("Hela"), "t-loki": terminal("Loki"), "t-sif": terminal("Sif") } });
  terminalStatusStore.setState({ statuses: Object.fromEntries(["t-thor", "t-hela", "t-loki", "t-sif"].map((id) => [id, { state: "running" as const }])) });
  agentActivityStore.setState({
    activities: {
      "t-thor": { activity: "waiting", since: Date.now() - 120_000, message: "Wants to run a command: pnpm install" },
      "t-hela": { activity: "waiting", since: Date.now() - 300_000, message: "Has a question: Which page?" },
      "t-loki": { activity: "idle", since: Date.now() - 3_600_000, failed: "API Error: 529 Overloaded" },
      "t-sif": { activity: "working", since: Date.now() },
    },
  });
  workspaceProjectsStore.setState({ projectOf: { w1: "p1" } });
}

it("begins with who needs the person: the longest wait first, failures after, each in its own words", async () => {
  // At noon: an hour before is the same day, so the time stands without its day.
  vi.useFakeTimers({ now: new Date(2026, 0, 14, 12), toFake: ["Date"] });
  team();
  await render();
  expect(title()).toBe("3 agents need you");
  expect(card("needs-you")!.getAttribute("aria-labelledby")).toBe(host.querySelector("[data-home-title]")!.id);
  expect(rows().map((row) => row.dataset.agent)).toEqual(["t-hela", "t-thor", "t-loki"]);
  expect(rows().map((row) => row.querySelector("[data-head]")!.textContent)).toEqual(["Has a question", "Wants to run a command", "The run failed"]);
  expect(rows().map((row) => row.querySelector("[data-words]")!.textContent)).toEqual(["Which page?", "pnpm install", "API Error: 529 Overloaded"]);
  expect(rows()[1].querySelector("[data-task]")!.textContent).toBe("Task of Thor");
  expect(rows()[1].querySelector("[data-when]")!.textContent).toMatch(/^since \d\d:\d\d$/);
  expect(rows()[2].querySelector("[data-when]")!.textContent).toMatch(/^at \d\d:\d\d$/);
  // One project: it is not said in the rows.
  expect(card("needs-you")!.querySelector("[data-project]")).toBeNull();
  // They are listed once: the card has the others only, and says where the rest are.
  const own = host.querySelector("[data-project-card]")!;
  expect([...own.querySelectorAll<HTMLElement>("[data-agents] [data-agent]")].map((row) => row.dataset.agent)).toEqual(["t-sif"]);
  expect(own.querySelector("[data-live]")!.textContent).toBe("3 listed above");
});

it("gives each row one button, which leads to the agent and answers nothing", async () => {
  team();
  await render();
  const buttons = rows().map((row) => [...row.querySelectorAll("button")]);
  expect(buttons.map((all) => all.length)).toEqual([1, 1, 1]);
  expect(buttons.map(([button]) => [button.textContent, button.getAttribute("aria-label")])).toEqual([
    ["Answer", "Answer: Hela"],
    ["Review", "Review: Thor"],
    ["Open", "Open: Loki"],
  ]);
  // A native button: the keyboard reaches and presses it.
  expect(buttons[1][0].tagName).toBe("BUTTON");
  await act(async () => buttons[1][0].click());
  expect(goToPlane).toHaveBeenCalledWith({ projectId: "p1", workspaceId: "w1", nodeId: "t-thor" }, "Thor");
  expect(card("needs-you")!.textContent).not.toMatch(/Allow|Deny/);
});

it("speaks of one agent in the singular, and names the project once there are several", async () => {
  waitingThor();
  projects = [project, { ...project, id: "p2", name: "web", liveAgents: 0, liveAgentIds: [] }];
  await render();
  expect(title()).toBe("1 agent needs you");
  expect(card("needs-you")!.querySelector("[data-project]")!.textContent).toBe("api");
  expect(host.querySelector("h2")!.textContent).toBe("Projects");
});

it("shows no count of waiting agents in the title bar: the page is that list", async () => {
  team();
  await render();
  expect(host.querySelector("[data-tauri-drag-region]")!.textContent).not.toMatch(/waiting/i);
});

it("lets the projects lead when nobody waits, with nothing empty in the list's place", async () => {
  await render();
  expect(title()).toBe("Projects");
  expect(card("needs-you")).toBeNull();
  expect(host.querySelector("h2")).toBeNull();
  expect(host.querySelector("header [data-add-project]")).not.toBeNull();
  // An agent of a canvas not read is counted on its project's card.
  expect(host.querySelector("[data-project-card] [data-more]")!.textContent).toBe("1 more agent");
});

it("says the week's limit only once it is high, and no figure it does not know", async () => {
  waitingThor();
  await render();
  expect(host.querySelector("[data-home-week]")).toBeNull();
  expect(host.textContent).not.toContain("—");
  const resetsAt = Date.now() + 86_400_000;
  const used = (usedPercent: number) =>
    act(async () => usageStore.setState({ accountLimits: { "": { models: [], at: 1, sevenDay: { usedPercent, resetsAt } } }, nodeAccounts: { "t-thor": { account: "", at: 1 } } } as never));
  await used(40);
  expect(host.querySelector("[data-home-week]")).toBeNull();
  await used(86);
  expect(host.querySelector("[data-home-week]")!.textContent).toMatch(/^86 % of the week's limit used · resets (\w{3} )?\d\d:\d\d$/);
  await act(async () => usageStore.setState({ accountLimits: {}, nodeAccounts: {} }));
});
