// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { open as pickDirectory } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { requestUi } from "@/commands/uiRequests";
import { AGENT_IDS, type AgentInfo, type ShellKind } from "@/ipc/pty";
import { projectsStore, type Project } from "@/store/projects";
import { freshStore } from "@/worktrees/fresh/freshStore";
import { uiStore } from "@/store/ui";
import { workspacesStore } from "@/store/workspaces";
import { agentsStore } from "./agentsStore";
import { defaultAgentStore } from "./defaultAgent";
import { AgentMenu } from "./AgentMenu";
import { launchPresetAt } from "@/agentPresets/launchPreset";
import { agentPresetsStore, BLANK_PRESET } from "@/agentPresets/store";
import { launchFolderKey, launchFolderStore } from "./launchFolder";
import { installAgent, pullOllamaModel } from "./installAgent";
import { launchAgent } from "./launchAgent";
import { arrive } from "@/canvas/arrive";
import { placeMarkdown } from "@/studio/placeMarkdown";
import { tabTo } from "@/components/ui/tabTo";
import { menuLayoutStore } from "@/menus/menuLayout";
import { menuDef } from "@/menus/menus";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/agentPresets/launchPreset", () => ({ launchPresetAt: vi.fn(() => Promise.resolve("node")) }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(() => Promise.resolve()) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(() => Promise.resolve(null)) }));
vi.mock("./quickActions", () => ({ placeFleet: vi.fn() }));
vi.mock("@/studio/placeMarkdown", () => ({ placeMarkdown: vi.fn(() => Promise.resolve()) }));
vi.mock("./installAgent", () => ({ installAgent: vi.fn(() => Promise.resolve("node")), pullOllamaModel: vi.fn(() => Promise.resolve("node")) }));
vi.mock("./launchAgent", async (importOriginal) => ({ ...(await importOriginal<typeof import("./launchAgent")>()), launchAgent: vi.fn(() => Promise.resolve("node")) }));
vi.mock("@/canvas/arrive", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/canvas/arrive")>()), arrive: vi.fn(() => true) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const only = (...ids: string[]): AgentInfo[] => AGENT_IDS.map((id) => ({ id, available: id === "shell" || id === "custom" || ids.includes(id) }));

let agents: AgentInfo[];
let models: string[];
let npm: boolean;
/** What `list_shells` finds on this machine. */
let shellList: ShellKind[];
let writes: { key: string; value: unknown }[];
/** What the backend was told about the folders of workspaces. */
let folderWrites: { id: string; folder: string | null }[];
let savedFolder: unknown;
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  agents = only("claude");
  models = [];
  npm = true;
  shellList = ["powershell"];
  vi.mocked(installAgent).mockClear();
  vi.mocked(pullOllamaModel).mockClear();
  agentsStore.setState({ agents: [], shells: [], loaded: false });
  uiStore.getState().setPlacing(null);
  projectsStore.setState({ projects: [], activeId: null });
  workspacesStore.setState({ projectId: null, workspaces: [], activeId: null, status: "loading" });
  launchFolderStore.setState({ projectId: null, recent: [], loaded: false });
  vi.mocked(pickDirectory).mockReset();
  writes = [];
  folderWrites = [];
  savedFolder = null;
  mockIPC((cmd, args) => {
    if (cmd === "get_setting") return (args as { key: string }).key === launchFolderKey("p1") ? savedFolder : null;
    if (cmd === "set_setting") writes.push(args as { key: string; value: unknown });
    if (cmd === "set_workspace_folder") folderWrites.push(args as { id: string; folder: string | null });
    if (cmd === "list_agents") return agents;
    if (cmd === "list_shells") return shellList;
    if (cmd === "list_ollama_models") return models;
    if (cmd === "refresh_path") return null;
    if (cmd === "npm_available") return npm;
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  clearMocks();
  document.body.replaceChildren();
});

const openMenu = async () => {
  await act(async () => root.render(<AgentMenu answersRequests trigger={() => <button type="button">open</button>} />));
  await act(async () => host.querySelector("button")!.click());
};
const button = (text: string) => [...document.body.querySelectorAll("button")].find((b) => b.textContent?.includes(text));
/** What the app's hint says: the tooltip of the control that has the keyboard (or the pointer). */
const hintShown = () => document.querySelector('[role="tooltip"]')?.textContent ?? "";
const installButtons = () => [...document.body.querySelectorAll<HTMLButtonElement>("[data-install]")];
const installOf = (id: string) => installButtons().find((b) => b.dataset.install === id)!;
/** The one row after the agents that launch: it opens the list of those to install. */
const installRow = () => document.body.querySelector<HTMLButtonElement>("[data-install-list]");
const openInstalls = () => act(async () => installRow()!.click());
/** The agents' rows with Claude alone installed: the Default agent, Custom last, then the one row that leads to the rest. */
const ROWS = ["claude", "custom", "manager", "install"];

it("lists the installed agents and one row, Install another agent, that opens the others with their Install", async () => {
  await openMenu();
  const picks = [...document.body.querySelectorAll<HTMLElement>("[data-agent-pick]")].map((el) => el.dataset.agentPick);
  expect(picks).toEqual(["claude", "custom", "shell"]);
  expect(installButtons()).toEqual([]);
  expect(installRow()!.textContent).toContain("Install another agent");
  await openInstalls();
  expect(installButtons().map((b) => b.dataset.install)).toEqual(["aider", "codex", "cursor", "gemini", "grok", "opencode", "qwen", "ollama"]);
  expect(installOf("codex").getAttribute("aria-label")).toBe("Install Codex");
  expect(installOf("codex").disabled).toBe(false);
  // Its Back leaves the agents' list as it was.
  await act(async () => document.body.querySelector<HTMLButtonElement>('[data-slot="popover-content"] button')!.click());
  expect(installRow()).not.toBeNull();
});

it("has no Install row when every agent is installed", async () => {
  agents = AGENT_IDS.map((id) => ({ id, available: true }));
  await openMenu();
  expect(installRow()).toBeNull();
});

it("greys an agent not yet known to be installed in the app's hint on a wrapper, never a native title", async () => {
  // Detection never answers: nothing is known missing, and no row is hidden.
  mockIPC((cmd) => (cmd === "list_agents" || cmd === "list_shells" ? new Promise(() => undefined) : undefined));
  await openMenu();
  const row = document.body.querySelector<HTMLButtonElement>('[data-agent-pick="codex"]')!;
  expect(row.disabled).toBe(true);
  expect(row.hasAttribute("title")).toBe(false);
  // The disabled row takes no pointer of its own: its wrapper does.
  await act(async () => {
    row.parentElement!.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerType: "mouse" }));
  });
  await act(async () => new Promise((resolve) => setTimeout(resolve, 450)));
  expect(hintShown()).toBe("codex was not found on this PC");
});

it("greys the Fleet row and says in words what it needs while no installed CLI can run one", async () => {
  await openMenu();
  const fleet = () => document.body.querySelector<HTMLButtonElement>("[data-fleet-pick]")!;
  expect(fleet().disabled).toBe(false);
  expect(fleet().querySelector("[data-fleet-needs]")).toBeNull();
  await act(async () => {
    await act(async () => undefined);
    agentsStore.setState({ agents: only("gemini"), loaded: true });
  });
  expect(fleet().disabled).toBe(true);
  expect(fleet().querySelector("[data-fleet-needs]")!.textContent).toBe("Needs a CLI that runs Fleets: Claude or Codex");
});

it("offers nothing before the agents are known", async () => {
  mockIPC((cmd) => (cmd === "list_agents" || cmd === "list_shells" ? new Promise(() => undefined) : undefined));
  await openMenu();
  expect(installButtons()).toEqual([]);
  expect(installRow()).toBeNull();
});

it("says in the Install list that Gemini's recursive deletes outside the worktree are not blocked, and under no agent dummyPlane guards", async () => {
  await openMenu();
  await openInstalls();
  const line = (id: string) => document.body.querySelector(`[data-deletes-not-blocked="${id}"]`);
  expect(line("gemini")?.textContent).toBe("Not guarded: recursive deletes outside the worktree are not blocked");
  // It sits in Gemini's row, under its name.
  expect(document.body.querySelector('[data-install-row="gemini"]')?.contains(line("gemini"))).toBe(true);
  expect(line("claude")).toBeNull();
  expect(document.body.querySelectorAll("[data-deletes-not-blocked]")).toHaveLength(1);
});

it("keeps that sentence out of an installed Gemini's row: it is its hint, and its description for a screen reader", async () => {
  agents = only("claude", "gemini");
  await openMenu();
  const row = document.body.querySelector<HTMLButtonElement>('[data-agent-pick="gemini"]')!;
  expect(row.textContent).not.toContain("Not guarded");
  expect(row.getAttribute("aria-description")).toBe("Not guarded: recursive deletes outside the worktree are not blocked");
  await act(async () => {
    row.parentElement!.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerType: "mouse" }));
  });
  await act(async () => new Promise((resolve) => setTimeout(resolve, 450)));
  expect(hintShown()).toBe("Not guarded: recursive deletes outside the worktree are not blocked");
  expect(document.body.querySelector('[data-agent-pick="claude"]')!.getAttribute("aria-description")).toBeNull();
});

it("shows the whole command before running it, then installs from the menu", async () => {
  await openMenu();
  await openInstalls();
  await act(async () => installOf("codex").click());
  const prompt = document.body.querySelector("[data-install-prompt='codex']")!;
  expect(prompt.querySelector("code")!.textContent).toBe('powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"');
  expect(prompt.textContent).toContain("In PowerShell:");
  expect(installAgent).not.toHaveBeenCalled();
  await act(async () => button("Run in a terminal")!.click());
  expect(installAgent).toHaveBeenCalledWith("codex", undefined);
  expect(document.body.querySelector("[data-install-prompt]")).toBeNull();
});

it("says that Gemini CLI needs Node.js, in cmd, and links to its page", async () => {
  await openMenu();
  await openInstalls();
  await act(async () => document.body.querySelector<HTMLButtonElement>("[data-install='gemini']")!.click());
  const prompt = document.body.querySelector("[data-install-prompt='gemini']")!;
  expect(prompt.textContent).toContain("Requires Node.js");
  expect(prompt.textContent).toContain("In Command Prompt:");
  await act(async () => button("Official page")!.click());
  expect(openUrl).toHaveBeenCalledWith("https://github.com/google-gemini/gemini-cli");
});

it("says npm is missing before anything runs, and checks again once Node.js is there", async () => {
  npm = false;
  await openMenu();
  await openInstalls();
  await act(async () => document.body.querySelector<HTMLButtonElement>("[data-install='gemini']")!.click());
  const prompt = document.body.querySelector("[data-install-prompt='gemini']")!;
  expect(prompt.textContent).toContain("npm was not found");
  expect(button("Run in a terminal")!.disabled).toBe(true);
  await act(async () => button("Download Node.js")!.click());
  expect(openUrl).toHaveBeenCalledWith("https://nodejs.org/en/download");
  npm = true;
  await act(async () => button("Check again")!.click());
  expect(prompt.textContent).not.toContain("npm was not found");
  expect(button("Run in a terminal")!.disabled).toBe(false);
  await act(async () => button("Run in a terminal")!.click());
  expect(installAgent).toHaveBeenCalledWith("gemini", undefined);
});

it("never looks for npm when the install does not need it", async () => {
  npm = false;
  await openMenu();
  await openInstalls();
  await act(async () => document.body.querySelector<HTMLButtonElement>("[data-install='codex']")!.click());
  expect(button("Run in a terminal")!.disabled).toBe(false);
});

it("opens on the install asked by the palette", async () => {
  await openMenu();
  await act(async () => requestUi({ kind: "agentMenu", view: { install: "aider" }, at: { x: 7, y: 8 } }));
  expect(document.body.querySelector("[data-install-prompt='aider']")).not.toBeNull();
  await act(async () => button("Run in a terminal")!.click());
  expect(installAgent).toHaveBeenCalledWith("aider", { x: 7, y: 8 });
});

it("goes back to the list of agents to install without installing", async () => {
  await openMenu();
  await openInstalls();
  await act(async () => installOf("codex").click());
  await act(async () => button("Install Codex")!.click());
  expect(document.body.querySelector("[data-install-prompt]")).toBeNull();
  expect(installButtons().length).toBeGreaterThan(0);
  expect(installAgent).not.toHaveBeenCalled();
});

it("installs where the radial menu was opened", async () => {
  await openMenu();
  await act(async () => requestUi({ kind: "agentMenu", view: "agents", at: { x: 5, y: 6 } }));
  await openInstalls();
  await act(async () => installOf("codex").click());
  await act(async () => button("Run in a terminal")!.click());
  expect(installAgent).toHaveBeenCalledWith("codex", { x: 5, y: 6 });
});

it("speaks English", async () => {
  await openMenu();
  await openInstalls();
  expect(installOf("codex").textContent).toBe("Install");
  await act(async () => installOf("codex").click());
  const prompt = document.body.querySelector("[data-install-prompt]")!;
  expect(prompt.textContent).toContain("In PowerShell:");
  expect(button("Run in a terminal")).toBeTruthy();
});

/** The field a label names, through its `for`. */
const field = (label: string) => {
  const tag = [...document.body.querySelectorAll("label")].find((l) => l.textContent === label);
  return tag ? (document.getElementById(tag.htmlFor) as HTMLInputElement | null) : null;
};
const type = async (input: HTMLInputElement, value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const placing = () => uiStore.getState().placing;

it("launches the palette's custom agent on the command typed in its form", async () => {
  await openMenu();
  await act(async () => requestUi({ kind: "agentMenu", view: "options" }));
  const command = field("Command to run")!;
  expect(document.getElementById(command.getAttribute("aria-describedby")!)!.textContent).toBe("A Custom terminal runs it in its shell when it starts");
  expect(button("Start the custom command")!.disabled).toBe(true);
  await type(command, "npm run dev");
  await act(async () => button("Start the custom command")!.click());
  expect(placing()).toEqual({ agent: "custom", options: expect.objectContaining({ command: "npm run dev", cwd: expect.any(String) }) });
});

it("opens the Custom row on its command, the last one filled in, before anything runs", async () => {
  await openMenu();
  await act(async () => button("Custom")!.click());
  expect(placing()).toBeNull();
  await type(field("Command to run")!, "cargo watch");
  await act(async () => button("Start the custom command")!.click());
  expect(placing()).toMatchObject({ agent: "custom", options: { command: "cargo watch" } });
  await act(async () => uiStore.getState().setPlacing(null));
  await act(async () => host.querySelector("button")!.click());
  await act(async () => button("Custom")!.click());
  expect(field("Command to run")!.value).toBe("cargo watch");
  expect(placing()).toBeNull();
});

it("keeps the command out of the footer's Options and out of the other agents' launches", async () => {
  await openMenu();
  await act(async () => button("Custom")!.click());
  await type(field("Command to run")!, "npm run dev");
  await act(async () => button("Custom command")!.click());
  await act(async () => button("Options")!.click());
  expect([...document.body.querySelectorAll("label")].map((l) => l.textContent)).toEqual(["Folder", "Shell", "Title", "Remote Control", "The next agent opens as a terminal you can reach from the web or your phone"]);
  expect(field("Command to run")).toBeNull();
  expect(button("Start the custom command")).toBeUndefined();
  expect(document.body.textContent).toContain("For the next starts");
  await type(field("Title")!, "API");
  await act(async () => button("Start options")!.click());
  await act(async () => button("Claude")!.click());
  expect(placing()).toMatchObject({ agent: "claude", options: { title: "API", command: "" } });
});

it("asks for Remote Control in the Options for one launch: that Claude is a terminal, the next a chat again", async () => {
  await openMenu();
  await act(async () => button("Options")!.click());
  const remote = document.body.querySelector<HTMLButtonElement>("[data-launch-remote]")!;
  await act(async () => remote.click());
  await act(async () => button("Start options")!.click());
  await act(async () => button("Claude")!.click());
  expect(placing()).toMatchObject({ agent: "claude", options: { remoteControl: true } });
  await act(async () => uiStore.getState().setPlacing(null));
  await openMenu();
  await act(async () => button("Claude")!.click());
  expect(placing()).not.toMatchObject({ options: { remoteControl: true } });
});

it("pulls an Ollama model from its picker, the menu closing on the terminal", async () => {
  agents = only("ollama");
  models = ["llama3.2:3b"];
  await openMenu();
  await act(async () => button("Ollama")!.click());
  await act(async () => button("qwen2.5-coder:7b")!.click());
  expect(pullOllamaModel).toHaveBeenCalledWith("qwen2.5-coder:7b", undefined);
  expect(button("qwen2.5-coder:7b")).toBeUndefined();
});

/** The project p1 is open on its workspace w1, its recent folders read; `folder` is the one w1 picked, if any. */
const inProject = async (path = "D:\\code\\api", folder: string | null = null) => {
  workspacesStore.setState({
    projectId: "p1",
    workspaces: [{ id: "w1", projectId: "p1", name: "Workspace 1", position: 0, pantheon: null, kind: "canvas", folder }],
    activeId: "w1",
    status: "ready",
  });
  projectsStore.setState({ projects: [{ id: "p1", name: "api", path, lastOpenedAt: 0, missing: false } as Project], activeId: "p1" });
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
};
const folderBar = () => document.body.querySelector<HTMLElement>("[data-launch-folder]")!;
const folderShown = () => folderBar().querySelector("[data-launch-folder-name]")!.textContent;
const pickNext = (path: string | null) => vi.mocked(pickDirectory).mockResolvedValueOnce(path);
/** Change folder, then "Choose a folder" in what it opens. */
const chooseFolder = async () => {
  await act(async () => button("Change folder")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  await act(async () => menuItem("Choose a folder").click());
};
const menuItem = (label: string) => [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) => item.textContent === label)!;
const recentShown = () => [...document.body.querySelectorAll<HTMLElement>("[data-recent-folder]")].map((b) => b.textContent);

it("shows the folder the next terminals start in at the top of the menu, its full path in the app's hint", async () => {
  await inProject();
  await openMenu();
  const popover = document.body.querySelector("[data-slot='popover-content']")!;
  expect(popover.firstElementChild).toBe(folderBar());
  expect(folderShown()).toBe("api");
  // No native title: the app's hint, which the keyboard reaches on Change folder.
  expect(folderBar().querySelector("[title]")).toBeNull();
  await act(async () => tabTo(button("Change folder")!));
  expect(document.querySelector('[role="tooltip"]')?.textContent).toContain("D:\\code\\api");
  expect(button("Change folder")).toBeTruthy();
  expect(button("Project folder")).toBeUndefined();
});

it("starts the agents it launches in the folder picked with Change folder, and keeps it for the next ones", async () => {
  await inProject();
  await openMenu();
  expect(placing()).toBeNull();
  pickNext("D:\\work\\lib");
  await chooseFolder();
  expect(pickDirectory).toHaveBeenCalledWith(expect.objectContaining({ directory: true, defaultPath: "D:\\code\\api" }));
  expect(folderShown()).toBe("lib");
  await act(async () => button("Claude")!.click());
  expect(placing()).toMatchObject({ agent: "claude", options: { cwd: "D:\\work\\lib" } });
  // Opened again, the choice is still there.
  await act(async () => uiStore.getState().setPlacing(null));
  await act(async () => host.querySelector("button")!.click());
  expect(folderShown()).toBe("lib");
});

it("offers a new worktree where the folder is chosen, and closes the menu for its window", async () => {
  await inProject();
  await openMenu();
  await act(async () => button("Change folder")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  await act(async () => menuItem("New worktree").click());
  expect(freshStore.getState()).toMatchObject({ shown: true, state: { step: "asked" } });
  expect(folderBar()).toBeNull();
  freshStore.setState({ shown: false, state: null });
});

it("changes nothing when the picker is cancelled", async () => {
  await inProject();
  await openMenu();
  pickNext(null);
  await chooseFolder();
  expect(folderShown()).toBe("api");
  expect(writes).toEqual([]);
});

it("goes back to the project folder with « Project folder »", async () => {
  await inProject();
  await openMenu();
  pickNext("D:\\work\\lib");
  await chooseFolder();
  await act(async () => tabTo(button("Project folder")!));
  expect(hintShown()).toContain("D:\\code\\api");
  await act(async () => button("Project folder")!.click());
  expect(folderShown()).toBe("api");
  expect(button("Project folder")).toBeUndefined();
  await act(async () => button("Claude")!.click());
  expect(placing()).toMatchObject({ options: { cwd: "D:\\code\\api" } });
});

it("lists the recent folders, and a click on one chooses it", async () => {
  await inProject();
  await openMenu();
  for (const path of ["D:\\work\\one", "D:\\work\\two"]) {
    pickNext(path);
    await chooseFolder();
  }
  // The folder in force is not listed again.
  expect(recentShown()).toEqual(["one"]);
  await act(async () => document.body.querySelector<HTMLElement>("[data-recent-folder]")!.click());
  expect(folderShown()).toBe("one");
  expect(recentShown()).toEqual(["two"]);
  await act(async () => tabTo(document.body.querySelector<HTMLElement>("[data-recent-folder]")!));
  expect(hintShown()).toBe("D:\\work\\two");
});

it("saves the folder on the workspace, and the recent folders for the project", async () => {
  await inProject();
  await openMenu();
  pickNext("D:\\work\\lib");
  await chooseFolder();
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(folderWrites).toEqual([{ id: "w1", folder: "D:\\work\\lib" }]);
  expect(writes).toEqual([{ key: "launch.folder.p1", value: { recent: ["D:\\work\\lib"] } }]);
});

it("shows the folder of the workspace, and the recent folders saved by an earlier session", async () => {
  savedFolder = { recent: ["D:\\work\\saved", "D:\\work\\older"] };
  await inProject("D:\\code\\api", "D:\\work\\saved");
  await openMenu();
  expect(folderShown()).toBe("saved");
  expect(recentShown()).toEqual(["older"]);
});

it("keeps a folder typed in the Options for the next launches, once the form is left", async () => {
  await inProject();
  await openMenu();
  await act(async () => button("Options")!.click());
  await type(field("Folder")!, "D:\\typed\\here");
  await act(async () => button("Start options")!.click());
  expect(folderShown()).toBe("here");
  await act(async () => button("Claude")!.click());
  expect(placing()).toMatchObject({ options: { cwd: "D:\\typed\\here" } });
});

it("does not keep a folder cleared in the Options: the next launches stay where they were", async () => {
  await inProject();
  await openMenu();
  await act(async () => button("Options")!.click());
  await type(field("Folder")!, "");
  await act(async () => button("Start options")!.click());
  expect(folderShown()).toBe("api");
  await act(async () => button("Claude")!.click());
  expect(placing()).toMatchObject({ options: { cwd: "D:\\code\\api" } });
});

it("follows a folder changed at the top of the menu after the Options were touched", async () => {
  await inProject();
  await openMenu();
  await act(async () => button("Options")!.click());
  await type(field("Title")!, "API");
  await act(async () => button("Start options")!.click());
  pickNext("D:\\work\\lib");
  await chooseFolder();
  await act(async () => button("Claude")!.click());
  expect(placing()).toMatchObject({ options: { title: "API", cwd: "D:\\work\\lib" } });
});

it("opens on the first agent, not on Change folder: Enter launches it rather than opening the picker", async () => {
  await inProject();
  // The agents are known, as they are once the app has started.
  agentsStore.setState({ agents, shells: ["powershell"], loaded: true });
  await openMenu();
  expect(document.activeElement?.textContent).toContain("Claude");
  expect(pickDirectory).not.toHaveBeenCalled();
});

it("grows from its trigger when clicked, but shows at once when a request (the palette, a shortcut) opens it", async () => {
  const content = () => document.body.querySelector('[data-slot="popover-content"]');
  await act(async () => root.render(<AgentMenu answersRequests trigger={() => <button type="button">open</button>} />));
  await act(async () => requestUi({ kind: "agentMenu", view: "agents" }));
  expect(content()?.hasAttribute("data-instant")).toBe(true);
  // Closed, then opened by its trigger: the popover's own entrance plays again.
  await act(async () => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  await act(async () => host.querySelector("button")!.click());
  expect(content()).not.toBeNull();
  expect(content()!.hasAttribute("data-instant")).toBe(false);
});

describe("the keyboard follows the menu's views (WCAG 2.4.3)", () => {
  const back = () => document.activeElement as HTMLElement | null;

  it("takes Back of an Install, then gives the keyboard back to that Install", async () => {
    await openMenu();
    await openInstalls();
    const install = installOf("codex");
    install.focus();
    await act(async () => install.click());
    expect(document.body.querySelector("[data-install-prompt]")).not.toBeNull();
    expect(back()?.textContent).toContain("Install Codex");
    expect(back()).not.toBe(document.body);
    await act(async () => back()!.click());
    expect(document.activeElement).toBe(installOf("codex"));
    // And Back of the list gives it to the row that opened the list.
    await act(async () => document.body.querySelector<HTMLButtonElement>('[data-slot="popover-content"] button')!.click());
    expect(document.activeElement).toBe(installRow());
  });

  it("takes Back of the Options, then gives the keyboard back to Options", async () => {
    await openMenu();
    const options = document.body.querySelector<HTMLButtonElement>("[data-launch-options]")!;
    options.focus();
    await act(async () => options.click());
    const content = document.body.querySelector("[data-slot='popover-content']")!;
    expect(content.contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.tagName).toBe("BUTTON");
    await act(async () => (document.activeElement as HTMLButtonElement).click());
    expect(document.activeElement).toBe(document.body.querySelector("[data-launch-options]"));
  });

  it("leaves the keyboard on Custom's command, and comes back to the Custom row", async () => {
    agents = only("claude");
    agentsStore.setState({ agents, shells: ["powershell"], loaded: true });
    await openMenu();
    const custom = document.body.querySelector<HTMLButtonElement>('[data-agent-pick="custom"]')!;
    await act(async () => custom.click());
    expect(document.activeElement?.tagName).toBe("INPUT");
    const backButton = [...document.body.querySelectorAll<HTMLButtonElement>("[data-slot='popover-content'] button")][0];
    await act(async () => backButton.click());
    expect(document.activeElement).toBe(document.body.querySelector('[data-agent-pick="custom"]'));
  });

  it("opens a requested view on its first control, never painting the agents list first", async () => {
    await act(async () => root.render(<AgentMenu answersRequests trigger={() => <button type="button">open</button>} />));
    await act(async () => requestUi({ kind: "agentMenu", view: { install: "aider" } }));
    expect(document.body.querySelector("[data-install-prompt='aider']")).not.toBeNull();
    const content = document.body.querySelector("[data-slot='popover-content']")!;
    expect(content.contains(document.activeElement)).toBe(true);
  });
});

const managerRow = () => document.body.querySelector<HTMLButtonElement>("[data-manager-pick]")!;

it("adds a Manager: the Default agent, placed with its Manager switch on", async () => {
  agents = only("claude", "codex");
  defaultAgentStore.setState({ choice: "codex", last: null });
  await openMenu();
  expect(managerRow().textContent).toBe("ManagerCodex, runs other agents");
  await act(async () => managerRow().click());
  expect(placing()).toEqual({ agent: "codex", options: expect.objectContaining({ manager: true }) });
  // The mark belongs to that one launch: the next agent is an ordinary one.
  await act(async () => uiStore.getState().setPlacing(null));
  await act(async () => host.querySelector("button")!.click());
  await act(async () => document.body.querySelector<HTMLButtonElement>('[data-agent-pick="claude"]')!.click());
  expect((placing() as { options: object }).options).not.toHaveProperty("manager");
  defaultAgentStore.setState({ choice: "last", last: null });
});

it("greys the Manager, saying why, when the Default agent can run no sub-agent", async () => {
  agents = only("aider");
  await openMenu();
  await act(async () => agentsStore.setState({ agents, loaded: true }));
  expect(managerRow().disabled).toBe(true);
  expect(managerRow().textContent).toContain("Needs a default agent that runs sub-agents");
});

/** The menu's sections and rows, in the order the keyboard and the eye meet them. */
const menuOrder = () =>
  [...document.body.querySelectorAll<HTMLElement>('[data-slot="popover-content"] [data-section], [data-slot="popover-content"] button')].flatMap((el) => {
    if (el.dataset.section) return [`§${el.textContent}`];
    if (el.dataset.agentPick) return [el.dataset.agentPick];
    if (el.dataset.installList !== undefined) return ["install"];
    if (el.dataset.managerPick !== undefined) return ["manager"];
    if (el.dataset.install || el.dataset.launchOptions !== undefined) return [];
    const text = el.textContent ?? "";
    return ["Fleet", "Board", "Markdown"].filter((name) => text.startsWith(name));
  });

it("has no Chat row: Claude's starts the same chat, whatever the Default agent is", async () => {
  agents = only("claude", "codex");
  defaultAgentStore.setState({ last: "codex" });
  await openMenu();
  expect(document.querySelector('[data-agent-pick="claude"]')).not.toBeNull();
  expect([...document.querySelectorAll("[data-agent-rows] button")].filter((row) => row.textContent?.startsWith("Chat"))).toEqual([]);
  expect(menuDef("menu.add").sections.flatMap((s) => s.keys)).not.toContain("studio.chat");
  defaultAgentStore.setState({ last: null });
});

it("groups what the menu adds under small headings: Agents, Terminals, Fleet and boards, then Files", async () => {
  await openMenu();
  const agents = ROWS;
  expect(menuOrder()).toEqual(["§Agents", ...agents, "§Terminals", "shell", "§Fleet and boards", "Fleet", "Board", "§Files", "Markdown"]);
  // The heading that said what is not an agent is gone: the sections say it.
  expect(document.body.querySelector("[data-not-agents]")).toBeNull();
  expect(document.body.textContent).not.toContain("Not an agent");
  // Each section is a group named by its heading, for a screen reader.
  for (const group of document.body.querySelectorAll<HTMLElement>('[data-slot="popover-content"] [role="group"]')) {
    expect(document.getElementById(group.getAttribute("aria-labelledby")!)?.hasAttribute("data-section")).toBe(true);
  }
  expect(document.body.querySelectorAll('[data-slot="popover-content"] [role="group"]')).toHaveLength(4);
});

it("keeps the launch folder on top and the place hint with Options at the bottom, around the sections", async () => {
  await openMenu();
  const content = document.body.querySelector<HTMLElement>('[data-slot="popover-content"]')!;
  const buttons = [...content.querySelectorAll<HTMLButtonElement>("button")];
  expect(buttons[0].textContent).toBe("Change folder");
  expect(buttons[buttons.length - 1].textContent).toBe("Options");
  expect(content.textContent).toContain("Click the canvas to place it");
});

it("takes the keyboard on the first usable agent, and Tab follows the sections", async () => {
  agentsStore.setState({ agents, shells: ["powershell"], loaded: true });
  await openMenu();
  expect(document.activeElement?.textContent).toContain("Claude");
  const content = document.body.querySelector<HTMLElement>('[data-slot="popover-content"]')!;
  const tabbable = [...content.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")].map((b) => b.textContent ?? "");
  const at = (text: string) => tabbable.findIndex((label) => label.startsWith(text));
  expect(at("Change folder")).toBe(0);
  expect([at("Claude"), at("dummyPlane terminal"), at("Fleet"), at("Board"), at("Markdown"), at("Options")]).toEqual(
    [at("Claude"), at("dummyPlane terminal"), at("Fleet"), at("Board"), at("Markdown"), at("Options")].sort((a, b) => a - b),
  );
  expect(at("Claude")).toBeGreaterThan(at("Change folder"));
  expect(at("Options")).toBe(tabbable.length - 1);
  // Escape closes it.
  await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  expect(document.body.querySelector('[data-slot="popover-content"]')).toBeNull();
});

it("opens a Markdown file of the project from Files, the menu closing for the system's dialog", async () => {
  vi.mocked(placeMarkdown).mockClear();
  await openMenu();
  const row = document.body.querySelector<HTMLButtonElement>("[data-markdown-pick]")!;
  expect(row.textContent).toBe("MarkdownA .md file of the project, rendered");
  await act(async () => row.click());
  expect(placeMarkdown).toHaveBeenCalledWith(undefined);
  expect(document.body.querySelector('[data-slot="popover-content"]')).toBeNull();
});

describe("Shell, the Terminals section's one row", () => {
  const shellRow = () => document.body.querySelector<HTMLButtonElement>('[data-agent-pick="shell"]')!;
  const shellPicks = () => [...document.body.querySelectorAll<HTMLButtonElement>("[data-shell-pick]")];

  it("is the section's only row, and names the shells it opens", async () => {
    shellList = ["powershell", "cmd", "gitbash", "wsl"];
    await openMenu();
    const section = document.body.querySelector('[data-section="terminals"]')!.parentElement!;
    expect([...section.querySelectorAll("button")]).toEqual([shellRow()]);
    expect(button("New agent")).toBeUndefined();
    expect(shellRow().textContent).toBe("dummyPlane terminalPowerShell, Command Prompt, Git Bash, WSL");
  });

  it("asks which shell, and places a Shell terminal in the one picked", async () => {
    shellList = ["powershell", "cmd", "gitbash", "wsl"];
    await openMenu();
    await act(async () => shellRow().click());
    expect(shellPicks().map((b) => b.dataset.shellPick)).toEqual(["powershell", "cmd", "gitbash", "wsl"]);
    expect(shellPicks().map((b) => b.textContent)).toEqual([
      "PowerShellWindows PowerShell",
      "Command Promptcmd.exe",
      "Git Bashbash from Git for Windows",
      "WSLyour default Linux distribution",
    ]);
    // The first shell, the agents' own, has the keyboard: Enter opens it.
    expect(document.activeElement).toBe(shellPicks()[0]);
    expect(document.body.textContent).toContain("Click the canvas to place it");
    await act(async () => shellPicks()[3].click());
    expect(placing()).toMatchObject({ agent: "shell", options: { shell: "wsl", command: "" } });
    expect(document.body.querySelector('[data-slot="popover-content"]')).toBeNull();
  });

  it("remembers the shell picked last, and never gives WSL to the next agents", async () => {
    shellList = ["powershell", "cmd", "wsl"];
    await openMenu();
    await act(async () => shellRow().click());
    await act(async () => shellPicks()[2].click());
    // Opened again: WSL has the check and the keyboard.
    await act(async () => host.querySelector("button")!.click());
    await act(async () => shellRow().click());
    expect(document.activeElement).toBe(shellPicks()[2]);
    expect(shellPicks()[2].querySelector("svg.lucide-check")).not.toBeNull();
    expect(shellPicks()[0].querySelector("svg.lucide-check")).toBeNull();
    // An agent still starts in the agents' shell.
    await act(async () => document.body.querySelector<HTMLButtonElement>("[data-slot='popover-content'] button")!.click());
    await act(async () => button("Claude")!.click());
    expect(placing()).toMatchObject({ agent: "claude", options: { shell: "powershell" } });
  });

  it("gives the keyboard back to the Shell row when Back leaves the shells", async () => {
    shellList = ["powershell", "cmd"];
    await openMenu();
    shellRow().focus();
    await act(async () => shellRow().click());
    expect(shellPicks()).toHaveLength(2);
    await act(async () => document.body.querySelector<HTMLButtonElement>("[data-slot='popover-content'] button")!.click());
    expect(document.activeElement).toBe(shellRow());
  });

  it("opens at once when this machine has one shell", async () => {
    shellList = ["default"];
    await openMenu();
    expect(shellRow().querySelector("svg.lucide-chevron-right")).toBeNull();
    await act(async () => shellRow().click());
    expect(shellPicks()).toHaveLength(0);
    expect(placing()).toMatchObject({ agent: "shell", options: { shell: "default" } });
  });
});

describe("the whole menu, whatever a request asked for", () => {
  const agentsOnly = ROWS;
  const content = () => document.body.querySelector<HTMLElement>('[data-slot="popover-content"]')!;
  const mount = () => act(async () => root.render(<AgentMenu answersRequests trigger={() => <button type="button">open</button>} />));
  /** Escape, from where the keyboard is: the menu closes. */
  const close = async () => {
    await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(document.body.querySelector('[data-slot="popover-content"]')).toBeNull();
  };
  /** A sub-view's Back is its first control. */
  const goBack = () => act(async () => content().querySelector<HTMLButtonElement>("button")!.click());
  const whole = ["§Agents", ...agentsOnly, "§Terminals", "shell", "§Fleet and boards", "Fleet", "Board", "§Files", "Markdown"];

  it("opens whole on a request for the agents, where the radial menu was pressed: the \"Start another agent\" list is OtherAgentMenu's, not this menu's", async () => {
    agentsStore.setState({ agents, shells: ["powershell"], loaded: true });
    await mount();
    await act(async () => requestUi({ kind: "agentMenu", view: "agents", at: { x: 5, y: 6 } }));
    expect(menuOrder()).toEqual(whole);
    expect(content().textContent).not.toContain("Start an agent");
    expect(content().textContent).toContain("started where you clicked");
  });

  it("takes the keyboard on the first usable agent", async () => {
    agentsStore.setState({ agents, shells: ["powershell"], loaded: true });
    await mount();
    await act(async () => requestUi({ kind: "agentMenu", view: "agents" }));
    expect(document.activeElement?.textContent).toContain("Claude");
  });

  it("goes back to the whole menu from the palette's custom agent and Ollama, whether it was open or closed", async () => {
    // The agents are known: the keyboard enters the menu, and Escape is heard from it.
    agentsStore.setState({ agents, shells: ["powershell"], loaded: true });
    await mount();
    await act(async () => requestUi({ kind: "agentMenu", view: "agents" }));
    // Still open: another request, the palette's "Start a custom agent", for the Custom form.
    await act(async () => requestUi({ kind: "agentMenu", view: "options" }));
    expect(content().textContent).toContain("Start the custom command");
    await goBack();
    expect(menuOrder()).toEqual(whole);
    // And from closed: the same, whatever the menu was before.
    await close();
    await act(async () => requestUi({ kind: "agentMenu", view: "ollama" }));
    await goBack();
    expect(menuOrder()).toEqual(whole);
  });

  it("gives the keyboard back to what opened a sub-view, Back from Custom, Ollama, an Install or the Options", async () => {
    // Ollama is there to be picked, and the Install list is tried too.
    agents = only("claude", "ollama");
    agentsStore.setState({ agents, shells: ["powershell"], loaded: true });
    await mount();
    await act(async () => requestUi({ kind: "agentMenu", view: "agents" }));
    // Ollama is installed here: its row stands before Custom's.
    const withOllama = whole.flatMap((name) => (name === "custom" ? ["ollama", name] : [name]));
    for (const opener of ['[data-agent-pick="custom"]', '[data-agent-pick="ollama"]', "[data-install-list]", "[data-launch-options]"]) {
      const from = content().querySelector<HTMLButtonElement>(opener)!;
      from.focus();
      await act(async () => from.click());
      expect(menuOrder(), opener).not.toContain("§Agents");
      await goBack();
      expect(menuOrder(), opener).toEqual(withOllama);
      expect(document.activeElement, opener).toBe(content().querySelector(opener));
    }
  });

  it("launches where the radial menu was pressed and gives the new terminal the keyboard: the trigger does not take it back", async () => {
    agentsStore.setState({ agents, shells: ["powershell"], loaded: true });
    vi.mocked(arrive).mockClear();
    await mount();
    await act(async () => requestUi({ kind: "agentMenu", view: "agents", at: { x: 5, y: 6 } }));
    await act(async () => content().querySelector<HTMLButtonElement>('[data-agent-pick="claude"]')!.click());
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(vi.mocked(launchAgent).mock.lastCall?.[2]).toEqual({ x: 5, y: 6 });
    expect(arrive).toHaveBeenCalledWith("node", { moveView: false });
    expect(document.body.querySelector('[data-slot="popover-content"]')).toBeNull();
    expect(document.activeElement).not.toBe(host.querySelector("button"));
  });
});

it("fits under the title bar at 960x600: its rows scroll, the launch folder and the Options footer stay out of the scroll", async () => {
  await openMenu();
  const content = document.body.querySelector<HTMLElement>('[data-slot="popover-content"]')!;
  // Capped at the room Radix measured inside the collision padding, a column.
  expect([...content.classList]).toEqual(expect.arrayContaining(["max-h-(--radix-popover-content-available-height)", "flex", "flex-col", "w-72"]));
  const rows = content.querySelector<HTMLElement>("[data-agent-rows]")!;
  expect([...rows.classList]).toEqual(expect.arrayContaining(["min-h-0", "overflow-y-auto"]));
  expect(rows.contains(content.querySelector("[data-launch-folder]"))).toBe(false);
  expect(rows.contains(content.querySelector("[data-launch-options]"))).toBe(false);
  expect(rows.querySelector('[data-agent-pick="claude"]')).not.toBeNull();
});

it("lists the Default agent first, then the other installed CLIs by name, with those not installed behind the Install row", async () => {
  agents = only("claude", "gemini", "codex");
  await openMenu();
  const picks = [...document.body.querySelectorAll<HTMLElement>("[data-agent-pick]")].map((el) => el.dataset.agentPick);
  expect(picks).toEqual(["claude", "codex", "gemini", "custom", "shell"]);
  expect(document.body.querySelector("[data-not-installed-heading]")).toBeNull();
  // The row follows the last agent that launches, Custom, and the Manager's; it names what it holds.
  expect(menuOrder().slice(1, 7)).toEqual(["claude", "codex", "gemini", "custom", "manager", "install"]);
  expect(installRow()!.textContent).toContain("Aider, Cursor (legacy CLI), Grok Build, OpenCode, Qwen Code, Ollama");
  await openInstalls();
  expect(installButtons().map((b) => b.dataset.install)).toEqual(["aider", "cursor", "grok", "opencode", "qwen", "ollama"]);
});

it("puts the CLI launched last first, wherever it stands in the catalog", async () => {
  agents = only("claude", "qwen");
  defaultAgentStore.setState({ choice: "last", last: "qwen" });
  await openMenu();
  const picks = [...document.body.querySelectorAll<HTMLElement>("[data-agent-pick]")].map((el) => el.dataset.agentPick);
  expect(picks.slice(0, 2)).toEqual(["qwen", "claude"]);
  defaultAgentStore.setState({ choice: "last", last: null });
});

it("follows the person's layout: a hidden row is gone, a pinned one comes first under its own heading, the install row stays", async () => {
  agents = only("claude", "gemini", "codex");
  menuLayoutStore.setState({ layouts: { "menu.add": { pinned: ["studio.kanban"], order: [], hidden: ["agent.launch.gemini", "studio.markdown", "agent.install"] } } });
  try {
    await openMenu();
    const picks = [...document.body.querySelectorAll<HTMLElement>("[data-agent-pick]")].map((el) => el.dataset.agentPick);
    expect(picks).toEqual(["claude", "codex", "custom", "shell"]);
    expect(document.body.querySelector("[data-markdown-pick]")).toBeNull();
    // Pinned: the board's row leads, under "Pinned", and leaves its own section.
    const headings = [...document.body.querySelectorAll("[data-section]")].map((el) => el.textContent);
    expect(headings).toEqual(["Pinned", "Agents", "Terminals", "Fleet and boards"]);
    // Install another agent is locked: it stays though the layout hides it.
    expect(installRow()).not.toBeNull();
  } finally {
    menuLayoutStore.setState({ layouts: {} });
  }
});

describe("your presets in the + menu", () => {
  const withPresets = (names: string[]) => {
    projectsStore.setState({ projects: [], activeId: "p1" });
    agentPresetsStore.setState({
      byProject: { p1: { presets: names.map((name) => ({ ...BLANK_PRESET, id: name.toLowerCase(), name })), defaultId: null, subagentDefaultId: null } },
      status: { p1: "ready" },
    });
  };
  const rowOfPresets = () => document.querySelector<HTMLButtonElement>("[data-presets-pick]");
  afterEach(() => agentPresetsStore.setState({ byProject: {}, status: {} }));

  it("stand behind one row, and a press starts an agent from the preset", async () => {
    vi.mocked(launchPresetAt).mockClear();
    withPresets(["Reviewer", "Writer"]);
    await openMenu();
    expect(rowOfPresets()!.textContent).toContain("Your presets");
    expect(document.querySelector("[data-menu-preset]")).toBeNull();
    await act(async () => rowOfPresets()!.click());
    expect([...document.querySelectorAll("[data-menu-preset]")].map((e) => e.getAttribute("data-menu-preset"))).toEqual(["reviewer", "writer"]);
    await act(async () => document.querySelector<HTMLButtonElement>('[data-menu-preset="writer"]')!.click());
    expect(vi.mocked(launchPresetAt).mock.calls).toEqual([["writer", undefined, undefined]]);
    expect(rowOfPresets()).toBeNull();
  });

  it("have no row in a project with none", async () => {
    withPresets([]);
    await openMenu();
    expect(rowOfPresets()).toBeNull();
  });

  it("can be hidden, as the other rows", async () => {
    withPresets(["Reviewer"]);
    menuLayoutStore.setState({ layouts: { "menu.add": { pinned: [], order: [], hidden: ["agent.presets"] } } });
    await openMenu();
    expect(rowOfPresets()).toBeNull();
    menuLayoutStore.setState({ layouts: {} });
  });
});
