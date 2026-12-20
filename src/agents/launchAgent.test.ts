// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from "vitest";
import { workspacesStore } from "@/store/workspaces";
import { defaultLaunchOptions, launchAgent } from "./launchAgent";
import { nameForNewAgent } from "./naming";
import { personMayStart } from "./personStart";
import { addTerminal } from "./terminals";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("./terminals", () => ({ addTerminal: vi.fn(async () => "n1") }));
vi.mock("./personStart", () => ({ personMayStart: vi.fn(async () => true) }));
vi.mock("./naming", () => ({ nameForNewAgent: vi.fn(async () => "Batman") }));
vi.mock("./firstQuestion", () => ({ watchFirstQuestion: vi.fn() }));
vi.mock("@/agentPresets/launch", () => ({ projectOfWorkspace: () => null, withDefaultPreset: async (payload: unknown) => payload }));

beforeEach(() => {
  vi.clearAllMocks();
  workspacesStore.setState({ activeId: "w1" });
});

const created = () => vi.mocked(addTerminal).mock.calls[0][1];

it("gives an agent the next name of its pantheon", async () => {
  await launchAgent("claude", { ...defaultLaunchOptions(), title: "" }, { x: 0, y: 0 });
  expect(nameForNewAgent).toHaveBeenCalledTimes(1);
  expect(created().name).toBe("Batman");
});

it("names an install for what it does and leaves the pantheon's names to the agents", async () => {
  await launchAgent("custom", { ...defaultLaunchOptions(), title: "Installing Claude Code", command: "irm … | iex", oneShot: true }, { x: 0, y: 0 });
  expect(nameForNewAgent).not.toHaveBeenCalled();
  expect(created()).toMatchObject({ name: "Installing Claude Code", oneShot: true });
});

it("falls back to a pantheon name for a one-shot command with no title", async () => {
  await launchAgent("custom", { ...defaultLaunchOptions(), title: "  ", command: "ls", oneShot: true }, { x: 0, y: 0 });
  expect(created().name).toBe("Batman");
});

it("places nothing when the person gives up at the question on the project's setup", async () => {
  vi.mocked(personMayStart).mockResolvedValueOnce(false);
  expect(await launchAgent("claude", { ...defaultLaunchOptions(), cwd: "C:/example-project" }, { x: 0, y: 0 })).toBeNull();
  expect(personMayStart).toHaveBeenCalledWith("w1", ["claude"], "C:/example-project");
  expect(nameForNewAgent).not.toHaveBeenCalled();
  expect(addTerminal).not.toHaveBeenCalled();
});
