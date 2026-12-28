// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { toast } from "sonner";
import { openUrl } from "@tauri-apps/plugin-opener";
import { agentsStore } from "@/agents/agentsStore";
import { AGENT_IDS, type AgentInfo } from "@/ipc/pty";
import type { Project } from "@/ipc/db";
import { HomeScreen } from "./HomeScreen";
import { installFromHome } from "./installFromHome";
import { errorToasts } from "@/lib/errorToast.testkit";

// Excalidraw does not load under Vitest (roughjs); the search field reaches it through the command registry.
vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("./installFromHome", () => ({ installFromHome: vi.fn(() => Promise.resolve()) }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(() => Promise.resolve()) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const only = (...ids: string[]): AgentInfo[] => AGENT_IDS.map((id) => ({ id, available: id === "shell" || id === "custom" || ids.includes(id) }));
const project: Project = { id: "p1", name: "api", path: "C:/code/api", position: 0, lastOpenedAt: 0, workspaceCount: 1, missing: false, liveAgents: 0 };

let agents: AgentInfo[];
let projects: Project[];
/** What `git --version` answered in the diagnostics; null without Git. */
let git: string | null;
let calls: string[];
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  agents = only();
  projects = [];
  git = "git version 2.47.0";
  calls = [];
  vi.mocked(installFromHome).mockClear();
  agentsStore.setState({ agents: [], shells: [], loaded: false });
  mockWindows("main");
  mockIPC(
    (cmd) => {
      calls.push(cmd);
      if (cmd === "list_projects") return projects;
      if (cmd === "list_agents") return agents;
      if (cmd === "list_shells") return ["powershell"];
      if (cmd === "refresh_path") return null;
      if (cmd === "npm_available") return true;
      if (cmd === "diagnostics") return { git };
      if (cmd === "plugin:window|is_maximized") return false;
    },
    { shouldMockEvents: true },
  );
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  clearMocks();
});

const render = () => act(async () => root.render(<HomeScreen />));
const panel = () => host.querySelector<HTMLElement>("[data-getting-started]");
const button = (text: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.includes(text))!;

it("guides a newcomer without agent nor project: three steps, then one card per installable CLI, none recommended", async () => {
  await render();
  expect(panel()?.textContent).toContain("Getting started");
  const steps = [...panel()!.querySelectorAll<HTMLElement>("li[data-step]")].map((li) => [li.dataset.step, li.dataset.done]);
  expect(steps).toEqual([
    // The project first: the install terminal opens on a project's canvas.
    ["project", "false"],
    ["agent", "false"],
    ["launch", "false"],
  ]);
  const card = host.querySelector<HTMLElement>("[data-no-agent]")!;
  expect(card.textContent).toContain("No coding agent found");
  // By name, Ollama last as in every launch list, every card of the same shape: no lead, no recommendation.
  const cards = [...card.querySelectorAll<HTMLElement>("[data-agent-card]")];
  expect(cards.map((c) => c.dataset.agentCard)).toEqual(["aider", "claude", "codex", "cursor", "gemini", "grok", "opencode", "qwen", "ollama"]);
  for (const c of cards) {
    expect(c.querySelectorAll("[data-install]")).toHaveLength(1);
    expect(c.querySelectorAll("[data-copy]")).toHaveLength(1);
    expect(c.querySelectorAll("[data-link]")).toHaveLength(1);
  }
  expect(card.textContent).not.toMatch(/recommended|Required for/i);
});

it("tells, from the capability table, what each card's CLI gets from dummyPlane", async () => {
  await render();
  const line = (id: string) => host.querySelector(`[data-agent-card='${id}'] [data-features]`)!.textContent;
  expect(line("claude")).toBe("Runs Fleets, sub-agents and the usage meter");
  expect(line("codex")).toBe("Runs Fleets, sub-agents and the usage meter");
  expect(line("gemini")).toBe("Runs sub-agents and the usage meter");
  for (const id of ["qwen", "cursor", "opencode", "aider", "ollama"]) expect(line(id), id).toBe("Opens as a terminal on the canvas");
});

it("names, for launching an agent, only the routes that exist: the canvas's right-click and the palette's Ctrl+Shift+P, never Ctrl+K", async () => {
  await render();
  const hint = panel()!.querySelector("li[data-step='launch']")!.textContent!;
  expect(hint).toContain("Type a task at the bottom of the canvas");
  expect(hint).not.toContain("Ctrl+K");
});

it("copies any CLI's install command and opens its official page", async () => {
  const writeText = vi.fn(() => Promise.resolve());
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  await render();
  await act(async () => host.querySelector<HTMLElement>("[data-copy='claude']")!.click());
  expect(writeText).toHaveBeenCalledWith("irm https://claude.ai/install.ps1 | iex");
  await act(async () => host.querySelector<HTMLElement>("[data-copy='codex']")!.click());
  expect(writeText).toHaveBeenLastCalledWith('powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"');
  await act(async () => host.querySelector<HTMLElement>("[data-no-agent] [data-link='codex']")!.click());
  expect(openUrl).toHaveBeenCalledWith("https://github.com/openai/codex");
});

it("shows every CLI's command before installing it, Claude's included", async () => {
  await render();
  await act(async () => host.querySelector<HTMLButtonElement>("[data-install='claude']")!.click());
  expect(installFromHome).not.toHaveBeenCalled();
  expect(host.querySelector("[data-install-prompt='claude'] code")!.textContent).toBe("irm https://claude.ai/install.ps1 | iex");
  await act(async () => button("Run in a terminal").click());
  expect(installFromHome).toHaveBeenCalledWith("claude");
  expect(host.querySelector("[data-install-prompt]")).toBeNull();
});

it("shows the other agents' command before installing them", async () => {
  await render();
  const install = () => host.querySelector<HTMLButtonElement>("[data-no-agent] [data-install='gemini']")!;
  await act(async () => install().click());
  expect(installFromHome).not.toHaveBeenCalled();
  expect(host.querySelector("[data-install-prompt='gemini'] code")!.textContent).toBe("npm install -g @google/gemini-cli");
  await act(async () => button("Run in a terminal").click());
  expect(installFromHome).toHaveBeenCalledWith("gemini");
  expect(host.querySelector("[data-install-prompt]")).toBeNull();
});

it("brings the command into sight and gives it the keyboard, not its Run button, each time Install is pressed", async () => {
  const seen = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => undefined);
  await render();
  const install = host.querySelector<HTMLButtonElement>("[data-install='claude']")!;
  await act(async () => install.click());
  const box = () => host.querySelector("[data-install-prompt='claude']")!.parentElement!;
  expect(seen.mock.contexts).toEqual([box()]);
  // Enter pressed twice on Install must not run what was not read yet.
  expect(document.activeElement).toBe(box());
  install.focus();
  await act(async () => install.click());
  expect(seen).toHaveBeenCalledTimes(2);
  expect(document.activeElement).toBe(box());
  // Closed again, the keyboard is back where it was.
  await act(async () => button("Install Claude").click());
  expect(document.activeElement).toBe(install);
  seen.mockRestore();
});

it("closes the prompt without installing", async () => {
  await render();
  await act(async () => host.querySelector<HTMLButtonElement>("[data-install='qwen']")!.click());
  await act(async () => button("Install Qwen Code").click());
  expect(host.querySelector("[data-install-prompt]")).toBeNull();
  expect(installFromHome).not.toHaveBeenCalled();
});

it("says where the install terminal will open", async () => {
  await render();
  expect(host.querySelector("[data-no-agent]")!.textContent).toContain("Installing asks for a project folder first");
  await act(async () => root.unmount());
  projects = [project];
  root = createRoot(host);
  await render();
  expect(host.querySelector("[data-no-agent]")!.textContent).toContain("Installing opens a terminal in \"api\"");
});

it("words the install in English", async () => {
  await render();
  const card = host.querySelector("[data-no-agent]")!;
  expect(card.querySelector("[data-install='claude']")!.getAttribute("aria-label")).toBe("Install Claude");
  expect(card.textContent).toContain("Installing asks for a project folder first");
  expect(card.textContent).toContain("Install one agent to start");
  // What Check again does is its hint, not a line beside it.
  expect(card.textContent).not.toContain("Reads Windows' PATH again");
});

it("reads Windows' PATH again before looking for the agents, then shows the steps done", async () => {
  await render();
  agents = only("claude");
  calls = [];
  await act(async () => button("Check again").click());
  expect(calls.filter((c) => c === "refresh_path" || c === "list_agents")).toEqual(["refresh_path", "list_agents"]);
  expect(host.querySelector("[data-no-agent]")).toBeNull();
  expect(panel()!.querySelector<HTMLElement>("li[data-step='agent']")!.dataset.done).toBe("true");
});

it("disappears once an agent is installed and a project added", async () => {
  agents = only("codex");
  projects = [project];
  await render();
  expect(panel()).toBeNull();
  expect(host.querySelector("[data-no-agent]")).toBeNull();
});

it("shows nothing before the agents are known, so it never flashes", async () => {
  projects = [project];
  mockIPC((cmd) => {
    if (cmd === "list_projects") return projects;
    if (cmd === "list_agents" || cmd === "list_shells") return new Promise(() => undefined);
    if (cmd === "plugin:window|is_maximized") return false;
  });
  await render();
  expect(panel()).toBeNull();
});

it("speaks English when the interface does", async () => {
  await render();
  expect(panel()?.textContent).toContain("Getting started");
  expect(host.querySelector("[data-no-agent]")!.textContent).toContain("No coding agent found");
  expect(button("Check again")).toBeTruthy();
});

it("says so when listing the agents fails, instead of silently hiding the panel", async () => {
  mockIPC((cmd) => {
    if (cmd === "list_projects") return [];
    if (cmd === "list_agents") throw new Error("boom");
    if (cmd === "list_shells") return [];
    if (cmd === "plugin:window|is_maximized") return false;
  });
  await render();
  expect(errorToasts(vi.mocked(toast.error))).toEqual([{ title: "Could not look for the installed agents", description: "boom" }]);
});

it("tells screen readers a step is done, with text instead of an aria-label on a span", async () => {
  agents = only("claude");
  await render();
  const done = panel()!.querySelector<HTMLElement>("li[data-step='agent']")!;
  expect(done.querySelector(".sr-only")?.textContent).toBe("done");
  expect(done.querySelector("[aria-label]")).toBeNull();
});

it("tells the user when the clipboard refuses the install command", async () => {
  Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn(() => Promise.reject(new Error("denied"))) }, configurable: true });
  await render();
  await act(async () => host.querySelector<HTMLElement>("[data-copy='claude']")!.click());
  expect(toast.error).toHaveBeenCalled();
});

/** The filled (accent) buttons of the screen: the outline and ghost ones carry a variant of their own. */
const filled = () => [...host.querySelectorAll<HTMLButtonElement>('button[data-variant="default"]')].map((b) => b.textContent?.trim());

it("has one filled button in every state, Add a project: no CLI leads the install cards", async () => {
  await render();
  expect(filled()).toEqual(["Add a project"]);
  expect(button("Check again").dataset.variant).toBe("outline");
  expect(host.querySelector<HTMLElement>("[data-install='claude']")!.dataset.variant).toBe("outline");
  await act(async () => root.unmount());
  agents = only("claude");
  root = createRoot(host);
  await render();
  expect(filled()).toEqual(["Add a project"]);
});

it("does not repeat the empty state under Getting started", async () => {
  await render();
  expect(panel()).not.toBeNull();
  expect(host.querySelector("[data-no-projects]")).toBeNull();
});

it("offers to install Git only when the diagnostics find none", async () => {
  await render();
  const gitLink = () => panel()!.querySelector("li[data-step='project'] [data-link]");
  expect(gitLink()).toBeNull();
  await act(async () => root.unmount());
  git = null;
  root = createRoot(host);
  await render();
  expect(gitLink()?.textContent).toContain("No Git? Install it");
});
