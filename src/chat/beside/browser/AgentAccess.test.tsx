// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const engine = vi.hoisted(() => ({ on: false, read: vi.fn(), set: vi.fn(), ensure: vi.fn(async () => "p1"), want: vi.fn(async () => {}) }));

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/engine/link", () => ({
  engineLink: { link: { phase: "connected", generation: 1 }, connection: {}, onChange: () => () => {}, want: () => {}, retryNow: () => {} },
}));
vi.mock("@/engine/workplace", () => ({ workplaceOf: async (cwd: string) => ({ project: cwd, worktree: null }) }));
vi.mock("@/engine/browser/access", () => ({ readAgentBrowser: engine.read, setAgentBrowser: engine.set }));
vi.mock("@/engine/engine", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/engine/engine")>()), ensureProject: engine.ensure }));
vi.mock("@/engine/roster", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/engine/roster")>()), wantChatList: engine.want }));

import { TooltipProvider } from "@/components/ui/tooltip";
import { shellStore } from "@/engine/roster";
import { emptyShell } from "@/engine/shell";
import { projectsStore } from "@/store/projects";
import { AgentAccessLine, AgentAccessSetting } from "./AgentAccess";
import { accessStore } from "./accessStore";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;
const draw = (what = <AgentAccessLine cwd="/work/example-project" />) => act(async () => root.render(<TooltipProvider>{what}</TooltipProvider>));
const button = (name: string) => [...document.body.querySelectorAll("button")].find((b) => b.textContent === name)!;
const click = (name: string) => act(async () => button(name).click());
const dialog = () => document.body.querySelector<HTMLElement>("[data-browser-access]");
const listed = (projects: typeof emptyShell.projects, sequence = 1) => shellStore.setState({ shell: { ...emptyShell, sequence, projects } });
const known = { p1: { id: "p1", title: "example-project", workspaceRoot: "/work/example-project" } };

beforeEach(() => {
  engine.on = false;
  engine.read.mockReset().mockImplementation(async () => engine.on);
  engine.set.mockReset().mockImplementation(async (_connection: unknown, _id: string, on: boolean) => (engine.on = on));
  engine.ensure.mockClear();
  accessStore.setState({ on: {} });
  listed(known);
  projectsStore.setState({ view: "project", activeId: "x", projects: [{ id: "x", name: "example-project", path: "/work/example-project" } as never] });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

it("is off until turned on: the rules are asked first, Cancel holding the keyboard, and nothing changes on Cancel", async () => {
  await draw();
  expect(host.textContent).toContain("Agents cannot use it in example-project");
  await click("Allow agents");
  expect(dialog()!.querySelectorAll("li")).toHaveLength(6);
  expect(dialog()!.textContent).toContain("A chat gets it when its agent next starts");
  expect(document.activeElement).toBe(button("Cancel"));
  await click("Cancel");
  expect(dialog()).toBeNull();
  expect(engine.set).not.toHaveBeenCalled();
});

it("is turned on by the person's click alone, and off again at once", async () => {
  await draw();
  await click("Allow agents");
  await click("Turn on");
  expect(engine.set).toHaveBeenCalledWith({}, "p1", true);
  expect(host.textContent).toContain("Agents can use it in example-project");
  await click("Turn off");
  expect(dialog()).toBeNull();
  expect(engine.set).toHaveBeenLastCalledWith({}, "p1", false);
  expect(host.textContent).toContain("Agents cannot use it in example-project");
});

it("shows what the engine says, not what was clicked", async () => {
  // The engine keeps it off.
  engine.set.mockResolvedValue(false);
  await draw();
  await click("Allow agents");
  await click("Turn on");
  expect(host.textContent).toContain("Agents cannot use it");
});

it("stays as it was when the change fails, and says why", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  engine.set.mockRejectedValue(new Error("the guard was not told"));
  await draw();
  await click("Allow agents");
  await click("Turn on");
  expect(host.textContent).toContain("Agents cannot use it in example-project");
  expect(host.textContent).toContain("Could not change the setting");
  expect(host.textContent).toContain("the guard was not told");
});

it("makes the engine's project on Turn on alone, never to read", async () => {
  listed({});
  await draw();
  expect(host.textContent).toContain("Agents cannot use it");
  expect(engine.read).not.toHaveBeenCalled();
  expect(engine.ensure).not.toHaveBeenCalled();
  await click("Allow agents");
  await click("Turn on");
  expect(engine.ensure).toHaveBeenCalledWith({}, "/work/example-project");
  expect(engine.set).toHaveBeenCalledWith({}, "p1", true);
});

it("says nothing before the engine's list is read", async () => {
  listed({}, -1);
  await draw();
  expect(host.textContent).toBe("");
  await draw(<AgentAccessSetting />);
  expect(host.textContent).toContain("You can change this once a chat has run");
  expect(host.textContent).not.toContain("Agents cannot");
});

it("stands in Settings › Agents for the project open, with the same dialog", async () => {
  await draw(<AgentAccessSetting />);
  expect(engine.want).toHaveBeenCalled();
  expect(host.textContent).toContain("Browser for agents");
  expect(host.textContent).toContain("Agents cannot use it in example-project");
  await click("Allow agents");
  await click("Turn on");
  expect(host.textContent).toContain("Agents can use it in example-project");
  await act(async () => projectsStore.setState({ view: "home", activeId: null }));
  expect(host.textContent).toBe("");
});
