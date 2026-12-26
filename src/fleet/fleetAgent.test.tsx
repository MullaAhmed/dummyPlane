// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { agentsStore } from "@/agents/agentsStore";
import { ensureFleetAgent, fleetAgent, fleetAgentStore, loadFleetAgent, whyNot } from "./fleetAgent";

let settings: Map<string, unknown>;

beforeEach(() => {
  settings = new Map();
  mockIPC((cmd, args) => {
    const a = args as { key: string; value: unknown };
    if (cmd === "get_setting") return settings.get(a.key) ?? null;
    if (cmd === "set_setting") settings.set(a.key, a.value);
    return undefined;
  });
  fleetAgentStore.setState({ agent: null });
  installed(["claude", "codex", "opencode"]);
});

/** The CLIs found on the PATH. */
function installed(ids: string[]) {
  agentsStore.setState({ loaded: true, agents: ["claude", "codex", "gemini", "opencode"].map((id) => ({ id, available: ids.includes(id) })) } as never);
}

describe("the CLI the Fleet runs on", () => {
  it("is Claude until a choice is made, Codex once chosen, and a choice that cannot carry a Fleet falls back to Claude", async () => {
    expect(fleetAgent()).toBe("claude");
    settings.set("fleet.agent", "codex");
    await loadFleetAgent();
    expect(fleetAgent()).toBe("codex");
    settings.set("fleet.agent", "opencode");
    await loadFleetAgent();
    expect(fleetAgentStore.getState().agent).toBe("opencode");
    expect(fleetAgent()).toBe("claude");
    settings.set("fleet.agent", "nonsense");
    await loadFleetAgent();
    expect(fleetAgentStore.getState().agent).toBeNull();
  });

  it("says why the other CLIs cannot carry a Fleet: their own limit, or just not yet", () => {
    expect(whyNot("claude")).toBeNull();
    expect(whyNot("codex")).toBeNull();
    expect(whyNot("opencode")).toEqual({ kind: "notYet" });
    // Gemini's read-only rail is built from its documentation and not yet run on it: said so, not "not supported".
    expect(whyNot("gemini")).toEqual({ kind: "unverified" });
    expect(whyNot("aider")).toEqual({ kind: "limit", why: "Aider has no MCP, so no dummyPlane tools" });
    expect(whyNot("ollama")).toMatchObject({ kind: "limit" });
  });

  it("never asks before a first Fleet: it takes the one set, or the first installed one that can carry it", async () => {
    await expect(ensureFleetAgent()).resolves.toBe("claude");
    installed(["codex", "opencode"]);
    await expect(ensureFleetAgent()).resolves.toBe("codex");
    installed(["claude", "codex"]);
    fleetAgentStore.setState({ agent: "codex" });
    await expect(ensureFleetAgent()).resolves.toBe("codex");
    // Nothing is stored by taking one: only the person's choice is.
    expect(settings.has("fleet.agent")).toBe(false);
  });
});
