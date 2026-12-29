// @vitest-environment happy-dom
import { act } from "react";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore } from "@/store/nodes";
import { agentsFolderStore, type AgentsFolder as Folder, type ScratchFolder } from "../agentsFolder";
import { worktreesFolder } from "../folders";
import { AgentsFolder } from "./AgentsFolder";
import { ScratchList } from "./ScratchList";

const reveal = vi.hoisted(() => ({ revealItemInDir: vi.fn(async () => undefined) }));
vi.mock("@tauri-apps/plugin-opener", () => reveal);
vi.mock("@excalidraw/excalidraw", () => ({}));

const PROJECT = "C:\\code\\example-project";
const DEFAULT = "C:\\code\\example-project\\.dummyplane\\worktrees";
const base: Folder = { folder: DEFAULT, project: null, everywhere: null, default: DEFAULT, shared: DEFAULT };
const scratch = (name: string, more: Partial<ScratchFolder> = {}): ScratchFolder => ({ name, path: `${DEFAULT}\\.scratch\\${name}`, bytes: 3 * 1024 ** 2, atLeast: false, changed: Date.now() - 2 * 3_600_000, heldBy: [], fresh: false, ...more });

let root: Root;
let calls: { cmd: string; args: Record<string, unknown> }[];
let answer: Record<string, (args: Record<string, unknown>) => unknown>;
const of = (cmd: string) => calls.filter((call) => call.cmd === cmd).map((call) => call.args);
const show = (what: React.ReactNode) => act(async () => root.render(what));
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((each) => each.textContent === text || each.getAttribute("aria-label") === text);
const click = (text: string) => act(async () => button(text)!.click());

beforeEach(() => {
  vi.clearAllMocks();
  calls = [];
  answer = { worktrees_folder: () => base };
  agentsFolderStore.setState({ folders: {} });
  nodesStore.setState({ nodes: {} });
  agentActivityStore.setState({ activities: {} });
  mockIPC((cmd, args) => {
    calls.push({ cmd, args: args as Record<string, unknown> });
    return answer[cmd]?.(args as Record<string, unknown>);
  });
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  clearMocks();
});

const inUse = () => document.querySelector("[data-folder-in-use]")?.textContent;

describe("the agents' folder", () => {
  it("is the project's own by default, before the app answered and after", async () => {
    expect(worktreesFolder(PROJECT)).toBe("C:/code/example-project/.dummyplane/worktrees");
    await show(<AgentsFolder project={PROJECT} scope="project" />);
    expect(inUse()).toBe("C:/code/example-project/.dummyplane/worktrees");
    expect(document.body.textContent).toContain("The default, inside the project");
    expect(button("Use the default")).toBeUndefined();
  });

  it("takes the folder picked, for this project, and goes back to the default", async () => {
    const chosen = { ...base, folder: "E:\\agents\\example-project-0a1b2c", project: "E:\\agents" };
    answer["plugin:dialog|open"] = () => "E:\\agents";
    answer.worktrees_folder_set = ({ folder }) => (folder ? chosen : base);
    await show(<AgentsFolder project={PROJECT} scope="project" />);
    await click("Choose a folder");
    expect(of("worktrees_folder_set")).toEqual([{ project: PROJECT, everywhere: false, folder: "E:\\agents" }]);
    expect(inUse()).toBe("E:/agents/example-project-0a1b2c");
    expect(worktreesFolder("c:/code/example-project/")).toBe("E:/agents/example-project-0a1b2c");
    await click("Use the default");
    expect(of("worktrees_folder_set")[1]).toEqual({ project: PROJECT, everywhere: false, folder: null });
    expect(inUse()).toBe("C:/code/example-project/.dummyplane/worktrees");
  });

  it("says why a folder is refused, and keeps the one in use", async () => {
    answer["plugin:dialog|open"] = () => "D:\\";
    answer.worktrees_folder_set = () => {
      throw "A whole drive cannot be the agents' folder. Choose a folder on it";
    };
    await show(<AgentsFolder project={PROJECT} scope="project" />);
    await click("Choose a folder");
    expect(document.body.textContent).toContain("This folder cannot be used");
    expect(document.body.textContent).toContain("A whole drive cannot be");
    expect(inUse()).toBe("C:/code/example-project/.dummyplane/worktrees");
  });

  it("changes nothing when the picker is closed", async () => {
    answer["plugin:dialog|open"] = () => null;
    await show(<AgentsFolder project={PROJECT} scope="project" />);
    await click("Choose a folder");
    expect(of("worktrees_folder_set")).toEqual([]);
  });

  it("is set for every project on that side, and says when this one has its own", async () => {
    answer.worktrees_folder = () => ({ ...base, folder: "E:\\mine\\example-project-0a1b2c", project: "E:\\mine", everywhere: "E:\\all" });
    answer.worktrees_folder_set = () => base;
    await show(<AgentsFolder project={PROJECT} scope="everywhere" />);
    expect(inUse()).toBe("E:/all");
    expect(document.body.textContent).toContain("This project has its own folder");
    await click("Use the default");
    expect(of("worktrees_folder_set")).toEqual([{ project: PROJECT, everywhere: true, folder: null }]);
  });
});

describe("the temporary files", () => {
  const terminal = (name: string) => ({ workspaceId: "w", kind: "terminal" as const, payload: { title: `${name} fixes it`, name, agent: "claude" as const, cwd: PROJECT, shell: "default" as const, command: "" } });

  it("shows nothing when there are none", async () => {
    answer.worktrees_scratch = () => [];
    await show(<ScratchList project={PROJECT} turn={0} />);
    expect(document.querySelector("[data-scratch-list]")).toBeNull();
  });

  it("lists each with its size and last change, and tells the app who is at work", async () => {
    await nodesStore.getState().create("n1", terminal("Storm"));
    await nodesStore.getState().create("n2", terminal("Hulk"));
    agentActivityStore.setState({ activities: { n1: { activity: "working", since: 1 }, n2: { activity: "ready", since: 1 } } } as never);
    answer.worktrees_scratch = () => [scratch("storm", { heldBy: ["Storm"] }), scratch("rig", { fresh: true }), scratch("old-logs", { atLeast: true })];
    await show(<ScratchList project={PROJECT} turn={0} />);
    expect(of("worktrees_scratch")).toEqual([{ project: PROJECT, atWork: [{ node: "n1", name: "Storm", title: "Storm fixes it" }] }]);
    const rows = [...document.querySelectorAll("[data-scratch]")].map((each) => each.textContent);
    expect(rows[2]).toContain("at least 3 MB");
    expect(rows[2]).toContain("changed 2 h ago");
    // One of an agent at work, or just changed, has no way to its removal, and says why.
    expect(rows[0]).toContain("Storm is at work with it");
    expect(button("Remove storm")).toBeUndefined();
    expect(button("Remove rig")).toBeUndefined();
    expect(button("Remove old-logs")).toBeDefined();
    await click("Show old-logs");
    expect(reveal.revealItemInDir).toHaveBeenCalledWith(`${DEFAULT}\\.scratch\\old-logs`);
  });

  it("asks before it removes one, and reads the list again", async () => {
    let there = [scratch("rig"), scratch("logs")];
    answer.worktrees_scratch = () => there;
    answer.worktrees_scratch_remove = () => void (there = there.slice(1));
    await show(<ScratchList project={PROJECT} turn={0} />);
    await click("Remove rig");
    expect(document.body.textContent).toContain("Remove rig?");
    await click("Cancel");
    expect(of("worktrees_scratch_remove")).toEqual([]);
    await click("Remove rig");
    // The row says Remove too: the question's own answer.
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>("[role=dialog] button")].find((each) => each.textContent === "Remove")!.click());
    expect(of("worktrees_scratch_remove")).toEqual([{ project: PROJECT, path: `${DEFAULT}\\.scratch\\rig`, atWork: [] }]);
    expect([...document.querySelectorAll("[data-scratch]")].map((each) => each.getAttribute("data-scratch"))).toEqual(["logs"]);
  });
});
