// @vitest-environment happy-dom
import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { accountsStore } from "@/accounts/store";
import { claudeLaunchDefaults } from "@/ipc/claudeExtensions";
import { workspacesStore } from "@/store/workspaces";
import { watchFirstQuestion } from "./firstQuestion";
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
vi.mock("@/accounts/store", async (original) => ({ ...(await original<typeof import("@/accounts/store")>()), loadAccounts: vi.fn(async () => undefined) }));
vi.mock("@/ipc/claudeExtensions", () => ({ claudeLaunchDefaults: vi.fn(async () => ({})) }));
vi.mock("sonner", () => ({ toast: { info: vi.fn(), success: vi.fn(), error: vi.fn() } }));

beforeEach(() => {
  vi.clearAllMocks();
  workspacesStore.setState({ activeId: "w1" });
  accountsStore.setState({ profiles: [], active: null, loaded: true, unread: false });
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
  expect(personMayStart).toHaveBeenCalledWith("w1", ["claude"], "C:/example-project", { from: undefined });
  expect(nameForNewAgent).not.toHaveBeenCalled();
  expect(addTerminal).not.toHaveBeenCalled();
});

describe("every Claude agent the person starts is a chat", () => {
  it("opens a chat of the engine, on the model of their Claude settings, and watches no CLI screen", async () => {
    vi.mocked(claudeLaunchDefaults).mockResolvedValueOnce({ model: "opus" });
    await launchAgent("claude", defaultLaunchOptions(), { x: 0, y: 0 });
    expect(created()).toMatchObject({ agent: "claude", name: "Batman", engine: { model: "opus", mode: "auto" } });
    expect(created()).not.toHaveProperty("sessionId");
    expect(watchFirstQuestion).not.toHaveBeenCalled();
  });

  it("keeps a sign-in a terminal, which shows Claude's own first question", async () => {
    await launchAgent("claude", { ...defaultLaunchOptions(), accountId: "work", asTerminal: true }, { x: 0, y: 0 });
    expect(created()).not.toHaveProperty("engine");
    expect(watchFirstQuestion).toHaveBeenCalledWith("n1", "claude");
    expect(toast.info).not.toHaveBeenCalled();
  });

  it("opens an agent on another account as a chat of that account, and one with none on the profile new agents start with", async () => {
    await launchAgent("claude", { ...defaultLaunchOptions(), accountId: "work" }, { x: 0, y: 0 });
    expect(created()).toMatchObject({ accountId: "work", engine: { mode: "auto" } });
    expect(toast.info).not.toHaveBeenCalled();
    accountsStore.setState({ active: "home" });
    vi.mocked(addTerminal).mockClear();
    await launchAgent("claude", defaultLaunchOptions(), { x: 0, y: 0 });
    expect(created()).toMatchObject({ accountId: "home", engine: { mode: "auto" } });
  });

  it("opens Claude with Remote Control asked for as a terminal that starts with it on", async () => {
    await launchAgent("claude", { ...defaultLaunchOptions(), remoteControl: true }, { x: 0, y: 0 });
    expect(created()).not.toHaveProperty("engine");
    expect(created()).toMatchObject({ agent: "claude", remoteControl: true });
  });

  it("leaves another CLI a terminal of its own", async () => {
    await launchAgent("codex", defaultLaunchOptions(), { x: 0, y: 0 });
    expect(created()).toMatchObject({ agent: "codex" });
    expect(created()).not.toHaveProperty("engine");
    expect(watchFirstQuestion).toHaveBeenCalledWith("n1", "codex");
  });
});
