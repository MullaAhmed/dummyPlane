// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { toast } from "sonner";
import { errorToasts } from "@/lib/errorToast.testkit";
import { proxyModelsStore } from "@/modelProxy/models";
import { modelProxyStore } from "@/modelProxy/store";
import { DEFAULT_CLI_LEVELS, levelsLeftOut, loadModelRouter, modelRouterStore, restoreLadder, setCliLevel, setOwnLadder, setModelRouterOn, setRung } from "./modelRouterSetting";

/** The IPC calls made, in order. */
let calls: [string, unknown][];

/** Answers `get_setting` from `saved`, records every call; `fail` makes the named commands throw. */
function backend(saved: Record<string, unknown> = {}, fail: string[] = []) {
  mockIPC((cmd, args) => {
    calls.push([cmd, args]);
    if (fail.includes(cmd)) throw new Error(`${cmd} failed`);
    if (cmd === "get_setting") return saved[(args as { key: string }).key] ?? null;
    return undefined;
  });
}

const savedSettings = () => calls.filter(([cmd]) => cmd === "set_setting").map(([, args]) => args);

beforeEach(() => {
  calls = [];
  modelRouterStore.setState(modelRouterStore.getInitialState());
  proxyModelsStore.setState(proxyModelsStore.getInitialState());
  modelProxyStore.setState(modelProxyStore.getInitialState());
});
afterEach(() => {
  clearMocks();
  vi.restoreAllMocks();
});

describe("the model router setting", () => {
  it("is on until turned off, with no other CLI mapped: no Codex id is invented", () => {
    expect(modelRouterStore.getInitialState()).toEqual({ on: true, levels: {} });
    expect(DEFAULT_CLI_LEVELS).toEqual({});
  });

  it("reads the saved choice and map at boot", async () => {
    backend({ "agents.modelRouter": false, "agents.modelRouterLevels": { codex: { faible: "gpt-mini", eleve: "gpt-big" } } });
    await loadModelRouter();
    expect(modelRouterStore.getState()).toEqual({ on: false, levels: { codex: { faible: { agent: "codex", model: "gpt-mini" }, eleve: { agent: "codex", model: "gpt-big" } } } });
    expect(calls.filter(([cmd]) => cmd === "get_setting").map(([, args]) => args)).toEqual([{ key: "agents.modelRouter" }, { key: "agents.modelRouterLevels" }]);
  });

  it("stays on when nothing was saved, and takes only a saved false for off", async () => {
    backend();
    await loadModelRouter();
    expect(modelRouterStore.getState()).toEqual({ on: true, levels: {} });
    backend({ "agents.modelRouter": "off", "agents.modelRouterLevels": { codex: { moyen: "bad model" } } });
    await loadModelRouter();
    // A model no command line takes is dropped, as an unknown CLI would be.
    expect(modelRouterStore.getState()).toEqual({ on: true, levels: {} });
  });

  it("keeps the defaults when the settings cannot be read", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    backend({}, ["get_setting"]);
    await expect(loadModelRouter()).resolves.toBeUndefined();
    expect(modelRouterStore.getState()).toEqual({ on: true, levels: {} });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("model router settings"));
  });
});

describe("changing it", () => {
  it("turns the router off and on at once, and saves it", async () => {
    backend();
    await setModelRouterOn(false);
    expect(modelRouterStore.getState().on).toBe(false);
    await setModelRouterOn(true);
    expect(savedSettings()).toEqual([
      { key: "agents.modelRouter", value: false },
      { key: "agents.modelRouter", value: true },
    ]);
  });

  it("maps a level's model for Codex, trimmed; an empty field clears it", async () => {
    backend();
    expect(await setCliLevel("codex", "faible", "  gpt-mini ")).toBe(true);
    expect(await setCliLevel("codex", "eleve", "gpt-big")).toBe(true);
    expect(modelRouterStore.getState().levels).toEqual({ codex: { faible: { agent: "codex", model: "gpt-mini" }, eleve: { agent: "codex", model: "gpt-big" } } });
    expect(await setCliLevel("codex", "faible", "")).toBe(true);
    expect(await setCliLevel("codex", "eleve", "  ")).toBe(true);
    // Its own default, on a ladder that stays its own.
    expect(modelRouterStore.getState().levels).toEqual({ codex: { faible: { agent: "codex" }, eleve: { agent: "codex" } } });
    expect(savedSettings()[savedSettings().length - 1]).toEqual({ key: "agents.modelRouterLevels", value: { codex: { faible: { agent: "codex" }, eleve: { agent: "codex" } } } });
  });

  it("keeps nothing a command line would refuse, nor a Claude model for Codex", async () => {
    backend();
    await setCliLevel("codex", "moyen", "gpt-mid");
    for (const bad of ["gpt 5", "-m", "x;rm -rf", "sonnet", "claude-opus-5-6"]) {
      expect(await setCliLevel("codex", "moyen", bad)).toBe(false);
    }
    expect(modelRouterStore.getState().levels).toEqual({ codex: { moyen: { agent: "codex", model: "gpt-mid" } } });
    expect(savedSettings()).toHaveLength(1);
  });

  it("keeps the choice for the session and says so when it cannot be saved", async () => {
    const error = vi.spyOn(toast, "error").mockImplementation(() => "");
    backend({}, ["set_setting"]);
    await setModelRouterOn(false);
    expect(modelRouterStore.getState().on).toBe(false);
    expect(errorToasts(error)).toEqual([{ title: "Could not save the setting", description: expect.stringContaining("It applies until dummyPlane restarts") }]);
  });
});

describe("the levels map, read only in part", () => {
  const KEY = "agents.modelRouterLevels";
  const commands = () => calls.map(([cmd]) => cmd);

  it("says how much of what was saved is not read: nothing, some of its models, or all of them", () => {
    for (const whole of [null, undefined, {}, { codex: { faible: "gpt-mini", eleve: "gpt-big" } }]) expect(levelsLeftOut(whole), JSON.stringify(whole)).toBe("none");
    // A model no command line would take, a level and a CLI nobody knows: dropped, beside what is kept.
    for (const part of [{ codex: { faible: "gpt-mini", moyen: "bad model" } }, { codex: { faible: "gpt-mini", autre: "gpt-x" } }, { codex: { faible: "gpt-mini" }, aider: { faible: "g" } }]) {
      expect(levelsLeftOut(part), JSON.stringify(part)).toBe("some");
    }
    // Nothing of it is read.
    for (const all of [{ codex: { moyen: "bad model" } }, { aider: { faible: "g" } }, { codex: "gpt" }, "x", 4, []]) expect(levelsLeftOut(all), JSON.stringify(all)).toBe("all");
  });

  it("has its text kept aside before any save, whether some of it or all of it was left out", async () => {
    backend({ [KEY]: { codex: { faible: "gpt-mini", moyen: "bad model" } } });
    await loadModelRouter();
    expect(modelRouterStore.getState().levels).toEqual({ codex: { faible: { agent: "codex", model: "gpt-mini" } } });
    expect(calls.filter(([cmd]) => cmd === "keep_setting").map(([, args]) => args)).toEqual([{ key: KEY }]);
    expect(commands()).toEqual(["get_setting", "get_setting", "keep_setting"]);
    // Then a save goes after it.
    await setCliLevel("codex", "eleve", "gpt-big");
    expect(commands().slice(-2)).toEqual(["keep_setting", "set_setting"]);
    calls = [];
    modelRouterStore.setState(modelRouterStore.getInitialState());
    backend({ [KEY]: "garbage" });
    await loadModelRouter();
    expect(commands()).toEqual(["get_setting", "get_setting", "keep_setting"]);
  });

  it("keeps nothing aside for a map read whole, or never saved", async () => {
    backend({ [KEY]: { codex: { faible: "gpt-mini" } } });
    await loadModelRouter();
    backend();
    await loadModelRouter();
    expect(commands().filter((cmd) => cmd === "keep_setting")).toEqual([]);
  });

  it("stops reading the levels when their text cannot be kept, and still reads whether the router is on", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    backend({ "agents.modelRouter": false, [KEY]: { codex: { faible: "gpt-mini", moyen: "bad model" } } }, ["keep_setting"]);
    await loadModelRouter();
    expect(modelRouterStore.getState()).toEqual({ on: false, levels: {} });
    warn.mockRestore();
  });
});

describe("the ladders: a rung on another agent", () => {
  const KEY = "agents.modelRouterLevels";
  const V070 = { codex: { faible: "gpt-mini", eleve: "gpt-big" }, gemini: { moyen: "gemini-x" } };
  const lastSaved = () => savedSettings()[savedSettings().length - 1];

  it("keeps a map v0.7.0 saved whole, as rungs of each CLI's own ladder, and keeps nothing aside", async () => {
    backend({ [KEY]: V070 });
    await loadModelRouter();
    expect(modelRouterStore.getState().levels).toEqual({
      codex: { faible: { agent: "codex", model: "gpt-mini" }, eleve: { agent: "codex", model: "gpt-big" } },
      gemini: { moyen: { agent: "gemini", model: "gemini-x" } },
    });
    expect(calls.map(([cmd]) => cmd)).toEqual(["get_setting", "get_setting"]);
  });

  it("sends a Claude level to Codex, and saves it beside the strings v0.7.0 saved", async () => {
    backend({ [KEY]: V070 });
    await loadModelRouter();
    expect(await setRung("claude", "extreme", { agent: "codex", model: "gpt-x" })).toBe(true);
    expect(modelRouterStore.getState().levels.claude).toEqual({ extreme: { agent: "codex", model: "gpt-x" } });
    expect(lastSaved()).toEqual({ key: KEY, value: { ...V070, claude: { extreme: { agent: "codex", model: "gpt-x" } } } });
  });

  it("saves a rung on its own ladder's CLI as the model's name, and a rung with no model as an object", async () => {
    backend();
    await setRung("claude", "faible", { agent: "claude", model: "claude-sonnet-5-6" });
    await setRung("codex", "moyen", { agent: "gemini" });
    expect(lastSaved()).toEqual({ key: KEY, value: { claude: { faible: "claude-sonnet-5-6" }, codex: { moyen: { agent: "gemini" } } } });
  });

  it("clears a rung that says only the default, or none", async () => {
    backend();
    await setRung("claude", "extreme", { agent: "codex", model: "gpt-x" });
    await setRung("claude", "faible", { agent: "claude", model: "claude-sonnet-5-6" });
    // Fable 5.2 is extreme's own model: nothing to keep.
    expect(await setRung("claude", "extreme", { agent: "claude", model: "claude-fable-5-2" })).toBe(true);
    expect(modelRouterStore.getState().levels).toEqual({ claude: { faible: { agent: "claude", model: "claude-sonnet-5-6" } } });
    expect(await setRung("claude", "faible", undefined)).toBe(true);
    expect(modelRouterStore.getState().levels).toEqual({});
    expect(lastSaved()).toEqual({ key: KEY, value: {} });
    // The bare agent is the default too, on Claude; on Codex's own ladder it is kept.
    await setRung("claude", "moyen", { agent: "claude" });
    expect(modelRouterStore.getState().levels).toEqual({});
    await setRung("codex", "moyen", { agent: "codex", model: "gpt-mid" });
    expect(await setRung("codex", "moyen", { agent: "codex" })).toBe(true);
    expect(modelRouterStore.getState().levels).toEqual({ codex: { moyen: { agent: "codex" } } });
  });

  it("refuses a Claude model on Codex, and another maker's on Claude with no model proxy, and saves nothing", async () => {
    backend();
    proxyModelsStore.setState({ list: { state: "off" } });
    expect(await setRung("claude", "extreme", { agent: "codex", model: "claude-opus-5-6" })).toBe(false);
    expect(await setRung("claude", "extreme", { agent: "codex", model: "sonnet" })).toBe(false);
    expect(await setRung("codex", "faible", { agent: "claude", model: "gpt-mini" })).toBe(false);
    expect(await setRung("codex", "faible", { agent: "codex", model: "gpt 5" })).toBe(false);
    expect(modelRouterStore.getState().levels).toEqual({});
    expect(savedSettings()).toEqual([]);
  });

  it("keeps the model proxy's on Claude, and has the engine follow while the proxy is on", async () => {
    backend();
    proxyModelsStore.setState({ list: { state: "ready", names: ["team/kimi-k3:free"] } });
    const follows = () => calls.filter(([cmd]) => cmd === "model_proxy_levels").length;
    expect(await setRung("claude", "faible", { agent: "claude", model: "team/kimi-k3:free" })).toBe(true);
    expect(savedSettings()).toEqual([{ key: "agents.modelRouterLevels", value: { claude: { faible: "team/kimi-k3:free" } } }]);
    expect(follows()).toBe(0);
    modelProxyStore.setState({ proxy: { on: true } as never });
    await setRung("claude", "faible", undefined);
    expect(follows()).toBe(1);
  });

  it("reads a map mixing both shapes whole", () => {
    const mixed = {
      claude: { extreme: { agent: "codex", model: "gpt-x" }, faible: "claude-sonnet-5-6" },
      codex: { eleve: { agent: "claude", model: "claude-fable-5-2" }, moyen: { agent: "gemini" }, faible: "gpt-mini" },
    };
    expect(levelsLeftOut(mixed)).toBe("none");
    // A rung that cannot be read beside readable ones: some; only unreadable ones: all.
    expect(levelsLeftOut({ claude: { extreme: { agent: "codex", model: "gpt-x" }, faible: "gpt mini" } })).toBe("some");
    expect(levelsLeftOut({ claude: { extreme: { agent: "aider" } } })).toBe("all");
  });
});

describe("a tool's own models", () => {
  it("turns them on as its own defaults, off to follow again, and back with the Undo", async () => {
    backend();
    await setOwnLadder("codex", true);
    const own = { agent: "codex" };
    expect(modelRouterStore.getState().levels).toEqual({ codex: { faible: own, moyen: own, eleve: own, extreme: own } });
    await setCliLevel("codex", "eleve", "gpt-big");
    const old = await setOwnLadder("codex", false);
    expect(modelRouterStore.getState().levels).toEqual({});
    await restoreLadder("codex", old);
    expect(modelRouterStore.getState().levels.codex?.eleve).toEqual({ agent: "codex", model: "gpt-big" });
  });
});
