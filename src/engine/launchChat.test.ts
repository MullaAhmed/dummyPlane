import { beforeEach, describe, expect, it, vi } from "vitest";
import { accountsStore } from "@/accounts/store";
import type { AgentPreset } from "@/agentPresets/types";
import { claudeLaunchDefaults } from "@/ipc/claudeExtensions";
import type { TerminalPayload } from "@/nodes/types";
import { asChat, asLaunchedChat, CHAT_MODEL, launchAccount, launchEffort, launchesChat, launchModel, onOtherAccount } from "./launchChat";

vi.mock("@/ipc/claudeExtensions", () => ({ claudeLaunchDefaults: vi.fn() }));

const terminal = (over: Partial<TerminalPayload> = {}): TerminalPayload => ({
  title: "",
  name: "Batman",
  agent: "claude",
  cwd: "C:/example-project",
  shell: "default",
  command: "",
  sessionId: "11111111-2222-4333-8444-555555555555",
  ...over,
});

const preset = (over: Partial<AgentPreset>): AgentPreset => ({ id: "p1", name: "Frontend", model: null, effort: null, permission: null, ...over }) as AgentPreset;

beforeEach(() => {
  vi.clearAllMocks();
  accountsStore.setState({ profiles: [], active: null, loaded: true, unread: false });
});

describe("launchesChat", () => {
  it("makes a chat of every Claude agent the person starts", () => {
    expect(launchesChat("claude", {})).toBe(true);
  });

  it("keeps a copy of a terminal with Remote Control on a terminal: Remote Control is chosen explicitly, on a terminal", () => {
    expect(launchesChat("claude", { remoteControl: true })).toBe(false);
    expect(launchesChat("claude", { remoteControl: false })).toBe(true);
  });

  it("keeps the terminals that stay: another CLI, an install, a sign-in, Ollama; another account is a chat", () => {
    expect(launchesChat("codex", {})).toBe(false);
    expect(launchesChat("shell", {})).toBe(false);
    expect(launchesChat("claude", { oneShot: true })).toBe(false);
    expect(launchesChat("claude", { asTerminal: true })).toBe(false);
    expect(launchesChat("claude", { ollama: { model: "qwen" } })).toBe(false);
    expect(launchesChat("claude", { accountId: "work" })).toBe(true);
  });

  it("reads the profile new agents start with as another account, which a new chat starts on", () => {
    expect(onOtherAccount()).toBe(false);
    expect(launchAccount()).toBeUndefined();
    accountsStore.setState({ active: "work" });
    expect(onOtherAccount()).toBe(true);
    expect(launchesChat("claude", {})).toBe(true);
    expect([launchAccount(), launchAccount("home")]).toEqual(["work", "home"]);
  });
});

describe("asChat", () => {
  it("gives the chat a thread of its own in auto, and drops what a CLI session had", () => {
    const chat = asChat(terminal({ model: "opus", permission: "ask", remoteControl: true }), "claude-opus-5-6");
    expect(chat).not.toHaveProperty("sessionId");
    expect(chat).not.toHaveProperty("model");
    expect(chat).not.toHaveProperty("permission");
    expect(chat).not.toHaveProperty("remoteControl");
    expect(chat.engine).toMatchObject({ model: "claude-opus-5-6", mode: "auto" });
    expect(chat.engine?.threadId).toMatch(/^[0-9a-f-]{36}$/);
    expect(chat.engine).not.toHaveProperty("launched");
  });

  it("takes its preset's model, effort and permission, the last as a mode never above auto", () => {
    expect(asChat(terminal({ presetId: "p1" }), CHAT_MODEL, preset({ model: "haiku", effort: "low", permission: "edits" })).engine).toMatchObject({ model: "haiku", effort: "low", mode: "edits" });
    expect(asChat(terminal(), CHAT_MODEL, preset({ permission: "ask" })).engine).toMatchObject({ model: CHAT_MODEL, mode: "asks" });
    expect(asChat(terminal(), CHAT_MODEL, preset({ permission: "work" })).engine?.mode).toBe("auto");
    // The preset stays on the card: its kit applies it.
    expect(asChat(terminal({ presetId: "p1" }), CHAT_MODEL, preset({})).presetId).toBe("p1");
  });
});

describe("launchModel", () => {
  it("is the model the person's Claude settings give, as a terminal took it without --model", async () => {
    vi.mocked(claudeLaunchDefaults).mockResolvedValueOnce({ model: "opus" });
    expect(await launchModel("C:/example-project")).toBe("opus");
    expect(claudeLaunchDefaults).toHaveBeenCalledWith("C:/example-project");
  });

  it("is the chats' own when the settings name none, or cannot be read", async () => {
    vi.mocked(claudeLaunchDefaults).mockResolvedValueOnce({});
    expect(await launchModel("C:/example-project")).toBe(CHAT_MODEL);
    vi.mocked(claudeLaunchDefaults).mockRejectedValueOnce(new Error("no folder"));
    expect(await launchModel("C:/example-project")).toBe(CHAT_MODEL);
  });
});

describe("launchEffort", () => {
  it("takes the level the settings give the model, then the one for every model, then the engine's own for that model", async () => {
    vi.mocked(claudeLaunchDefaults).mockResolvedValue({ effort: "low", modelEfforts: { "claude-opus-5-6": "xhigh" } });
    expect(await launchEffort("C:/a", "claude-opus-5-6")).toBe("xhigh");
    expect(await launchEffort("C:/a", "claude-sonnet-5-6")).toBe("low");
    vi.mocked(claudeLaunchDefaults).mockResolvedValue({});
    expect(await launchEffort("C:/a", "claude-opus-5-6")).toBe("medium");
    expect(await launchEffort("C:/a", "claude-sonnet-5-5")).toBe("high");
    expect(await launchEffort("C:/a", "claude-opus-4-7")).toBe("xhigh");
    vi.mocked(claudeLaunchDefaults).mockRejectedValue(new Error("no folder"));
    expect(await launchEffort("C:/a", "claude-opus-5-6")).toBe("medium");
  });

  it("is written on every chat the person starts, a preset's or a copy's own first", async () => {
    vi.mocked(claudeLaunchDefaults).mockResolvedValue({ effort: "max" });
    expect((await asLaunchedChat(terminal())).engine?.effort).toBe("max");
    expect((await asLaunchedChat(terminal({ effort: "low" }))).engine?.effort).toBe("low");
  });
});
