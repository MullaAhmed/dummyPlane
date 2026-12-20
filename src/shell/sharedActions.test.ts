// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { showAbout } from "@/app/about";
import { canvasStore, EMPTY_VIEW } from "@/canvas/canvasStore";
import { agentsStore } from "@/agents/agentsStore";
import { launchAt, newConsole, placeFleet } from "@/agents/quickActions";
import { launchAgent } from "@/agents/launchAgent";
import { addFleet } from "@/fleet/fleets";
import { workspacesStore } from "@/store/workspaces";
import { readSource } from "@/theme/cssBlocks";
import { focusCommandBar } from "./commandBarFocus";
import { BOTTOM_BAR_HEIGHT, TOP_ROW_HEIGHT } from "./layout";
import { showTroubleshooting } from "./troubleshoot";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));
vi.mock("./troubleshoot", () => ({ showTroubleshooting: vi.fn(() => Promise.resolve()) }));
const { options } = vi.hoisted(() => ({ options: () => ({ cwd: "C:/code", shell: "default", title: "", command: "" }) }));
vi.mock("@/agents/launchAgent", () => ({ launchAgent: vi.fn(() => Promise.resolve()), defaultLaunchOptions: options }));
vi.mock("@/fleet/fleets", () => ({ addFleet: vi.fn(() => Promise.resolve()) }));

beforeEach(() => {
  mockIPC((cmd) => (cmd === "plugin:app|version" ? "0.1.0" : undefined));
  canvasStore.setState({ view: { ...EMPTY_VIEW, width: 1000, height: 800 } });
  workspacesStore.setState({ activeId: "w1" } as never);
});
afterEach(() => {
  clearMocks();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

it("opens Troubleshooting for \"About dummyPlane\", where the version and what the app is stand at the head, in a dialog that stays", async () => {
  await showAbout();
  expect(showTroubleshooting).toHaveBeenCalledWith({ instant: true });
});

it("launches an agent, or places a fleet, at the center of the work area", () => {
  launchAt("codex");
  const [agent, , center] = vi.mocked(launchAgent).mock.calls[0];
  expect(agent).toBe("codex");
  // Centred between the bars (the top row above, the command band below) in the 800 px canvas.
  const y = (TOP_ROW_HEIGHT + 800 - BOTTOM_BAR_HEIGHT) / 2;
  expect(center).toEqual({ x: 500, y });
  placeFleet();
  // No fleet type picked: a Generic fleet.
  expect(addFleet).toHaveBeenCalledWith("w1", { x: 500, y }, undefined);
});

it("launches an agent or places a fleet where the radial menu was opened", () => {
  launchAt("codex", { x: 10, y: 20 });
  expect(vi.mocked(launchAgent).mock.lastCall?.[2]).toEqual({ x: 10, y: 20 });
  placeFleet({ x: 30, y: 40 });
  expect(addFleet).toHaveBeenLastCalledWith("w1", { x: 30, y: 40 }, undefined);
  placeFleet({ x: 30, y: 40 }, "t-audit");
  expect(addFleet).toHaveBeenLastCalledWith("w1", { x: 30, y: 40 }, "t-audit");
});

it("puts the cursor in the command bar's field (\"Write an instruction\")", () => {
  expect(focusCommandBar()).toBe(false);
  document.body.innerHTML = '<div data-command-bar><textarea></textarea></div>';
  expect(focusCommandBar()).toBe(true);
  expect(document.activeElement).toBe(document.querySelector("textarea"));
  expect(readSource("shell/CommandBar.tsx")).toContain("data-command-bar");
});

it("keeps one implementation of each action: the buttons call the shared ones", () => {
  expect(readSource("shell/ToolRail.tsx")).toContain("fitScene");
  expect(readSource("shell/ZoomControl.tsx")).toContain("zoomTo(");
  // The scene's files: the palette's Scene commands, no longer a Settings section's buttons.
  expect(readSource("commands/catalog/drawing.ts")).toContain("exportCurrentScene");
  expect(readSource("settings/sections/HelpSection.tsx")).toContain("showTroubleshooting");
  expect(readSource("home/HomeScreen.tsx")).toContain('from "./addProject"');
  expect(readSource("shell/WorkspaceTabs.tsx")).toContain('from "./workspaceActions"');
  expect(readSource("shell/WindowControls.tsx")).toContain("toggleMaximizeWindow");
});

it("waits for the agent list before New console, instead of launching a Shell", async () => {
  agentsStore.setState({ agents: [], shells: [], loaded: false });
  mockIPC((cmd) => (cmd === "list_agents" ? [{ id: "claude", available: true }] : cmd === "list_shells" ? [] : undefined));
  await newConsole({ x: 1, y: 2 });
  expect(vi.mocked(launchAgent).mock.lastCall?.[0]).toBe("claude");
});
