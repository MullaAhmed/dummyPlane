// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { AGENT_IDS, type AgentInfo } from "@/ipc/pty";
import { defaultAgent } from "./catalog";
import { defaultAgentStore, loadDefaultAgent, noteLaunched, resolveDefaultAgent, setDefaultChoice, takesDefault } from "./defaultAgent";

const found = (...ids: string[]): AgentInfo[] => AGENT_IDS.map((id) => ({ id, available: ids.includes(id) || id === "shell" || id === "custom" }));

let settings: Map<string, unknown>;
beforeEach(() => {
  settings = new Map();
  mockIPC((cmd, args) => {
    const a = args as { key: string; value: unknown };
    if (cmd === "get_setting") return settings.get(a.key) ?? null;
    if (cmd === "set_setting") settings.set(a.key, a.value);
    return undefined;
  });
  defaultAgentStore.setState({ choice: "last", last: null });
  return () => clearMocks();
});

describe("the Default agent", () => {
  it("is the first installed CLI on a fresh machine, and a Shell when there is none", () => {
    expect(resolveDefaultAgent(found("gemini", "aider"))).toBe("gemini");
    expect(resolveDefaultAgent(found("codex", "claude"))).toBe("claude");
    expect(resolveDefaultAgent(found())).toBe("shell");
    expect(resolveDefaultAgent([])).toBe("shell");
  });

  it("skips Ollama and Custom, which need a model or a command, and never takes a Shell for a CLI", () => {
    expect(resolveDefaultAgent(found("ollama"))).toBe("shell");
    expect(takesDefault("ollama")).toBe(false);
    expect(takesDefault("custom")).toBe(false);
    expect(takesDefault("shell")).toBe(false);
    expect(takesDefault("opencode")).toBe(true);
  });

  it("is the CLI launched last while it is still installed, else the first installed one", () => {
    noteLaunched("codex");
    expect(resolveDefaultAgent(found("claude", "codex"))).toBe("codex");
    expect(resolveDefaultAgent(found("claude"))).toBe("claude");
    noteLaunched("gemini");
    expect(resolveDefaultAgent(found("claude", "codex", "gemini"))).toBe("gemini");
  });

  it("is the CLI fixed in Settings while it is installed, whatever was launched since", async () => {
    await setDefaultChoice("opencode");
    noteLaunched("claude");
    expect(resolveDefaultAgent(found("claude", "opencode"))).toBe("opencode");
    expect(resolveDefaultAgent(found("claude"))).toBe("claude");
    await setDefaultChoice("last");
    expect(resolveDefaultAgent(found("claude", "opencode"))).toBe("claude");
  });

  it("is what the catalog's defaultAgent gives, for each of its call sites", () => {
    noteLaunched("qwen");
    expect(defaultAgent(found("claude", "qwen"))).toBe("qwen");
  });

  it("counts only a CLI's launch: a Shell, a Custom command or an Ollama chat leaves the Default as it was", () => {
    noteLaunched("claude");
    for (const id of ["shell", "custom", "ollama"] as const) noteLaunched(id);
    expect(defaultAgentStore.getState().last).toBe("claude");
  });

  it("saves the last launch and the choice, and reads them back at boot", async () => {
    noteLaunched("codex");
    await setDefaultChoice("gemini");
    expect(settings.get("agent.last")).toBe("codex");
    expect(settings.get("agent.default")).toBe("gemini");
    defaultAgentStore.setState({ choice: "last", last: null });
    await loadDefaultAgent();
    expect(defaultAgentStore.getState()).toMatchObject({ choice: "gemini", last: "codex" });
  });

  it("ignores a setting it does not know", async () => {
    settings.set("agent.default", "nonsense");
    settings.set("agent.last", "shell");
    await loadDefaultAgent();
    expect(defaultAgentStore.getState()).toMatchObject({ choice: "last", last: null });
  });
});
