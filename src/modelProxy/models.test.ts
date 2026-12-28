// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { modelRouterStore } from "@/app/modelRouterSetting";
import { listedNow } from "@/agents/modelEfforts";
import { MODEL_CHOICES } from "@/mission/router";
import { teamRoute } from "@/mission/teamModel";
import { claudeChoices, claudeLists, loadProxyModels, othersOnProxy, proxyModelsRead, proxyModelsStore, useClaudeChoices, type ProxyList } from "./models";
import { levelsMissing, startable } from "./startModel";

const ipc = vi.hoisted(() => ({ agentModels: vi.fn() }));
vi.mock("@/ipc/agentModels", () => ipc);
// Excalidraw does not load under Vitest.
vi.mock("@excalidraw/excalidraw", () => ({}));

const [HAIKU, SONNET] = MODEL_CHOICES.map((choice) => choice.model);
const KIMI = "team/moonshotai/kimi-k3:free";
const ready = (...names: string[]): ProxyList => ({ state: "ready", names, levels: Object.fromEntries(names.map((name) => [name, []])) });
const on = (list: ProxyList) => proxyModelsStore.setState({ list });
const listed = (...ids: string[]) => ids.map((id) => ({ id, label: id, efforts: [], defaultEffort: null }));

beforeEach(() => {
  proxyModelsStore.setState(proxyModelsStore.getInitialState());
  modelRouterStore.setState({ on: true, levels: {} });
});
afterEach(() => void vi.clearAllMocks());

describe("the list", () => {
  it("is the proxy's while it is on, and dummyPlane's own four otherwise", async () => {
    ipc.agentModels.mockResolvedValue(listed("gpt-6.1-sol", SONNET, KIMI));
    await loadProxyModels();
    expect(ipc.agentModels).toHaveBeenCalledWith("claude", "");
    expect(claudeChoices(proxyModelsStore.getState().list)).toEqual([
      { model: SONNET, modelLabel: "Sonnet 5.6" },
      { model: "gpt-6.1-sol", modelLabel: "gpt-6.1-sol" },
      { model: KIMI, modelLabel: KIMI },
    ]);
    expect(othersOnProxy()).toEqual(["gpt-6.1-sol", KIMI]);
    ipc.agentModels.mockResolvedValue([]);
    await loadProxyModels();
    expect(proxyModelsStore.getState().list).toEqual({ state: "off" });
    expect(claudeChoices(proxyModelsStore.getState().list)).toBe(MODEL_CHOICES);
    expect(othersOnProxy()).toEqual([]);
  });

  it("says why there is none, and offers dummyPlane's own meanwhile", async () => {
    ipc.agentModels.mockRejectedValue({ kind: "invalidInput", message: "Your model proxy did not list its models (404)" });
    await loadProxyModels();
    const { list } = proxyModelsStore.getState();
    expect(list).toEqual({ state: "error", message: "Your model proxy did not list its models (404)" });
    expect(claudeChoices(list)).toBe(MODEL_CHOICES);
  });

  it("takes the later of two reads, whichever ends last", async () => {
    let first: (models: unknown) => void = () => {};
    ipc.agentModels.mockReturnValueOnce(new Promise((resolve) => (first = resolve))).mockResolvedValueOnce(listed("gpt-6.1-sol"));
    const old = loadProxyModels();
    await loadProxyModels();
    first([]);
    await old;
    expect(proxyModelsStore.getState().list).toEqual(ready("gpt-6.1-sol"));
  });

  it("is asked for again by a picker, now and then, when it could not be read", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    ipc.agentModels.mockRejectedValue(new Error("no answer"));
    await loadProxyModels();
    const Picker = () => createElement("p", null, useClaudeChoices("gpt-6.1-sol").map((choice) => choice.model).join(" "));
    const host = document.createElement("div");
    const show = async () => {
      const root = createRoot(host);
      await act(async () => root.render(createElement(Picker)));
      const text = host.textContent;
      act(() => root.unmount());
      return text;
    };
    ipc.agentModels.mockResolvedValue(listed("gpt-6.1-sol"));
    // The model it has is offered whatever the list.
    expect(await show()).toBe(["gpt-6.1-sol", ...MODEL_CHOICES.map((choice) => choice.model)].join(" "));
    expect(ipc.agentModels).toHaveBeenCalledTimes(1);
    now.mockReturnValue(1_020_000);
    expect(await show()).toBe("gpt-6.1-sol");
    expect(ipc.agentModels).toHaveBeenCalledTimes(2);
    now.mockRestore();
  });

  it("is waited for only while it is read, and not for ever", async () => {
    await proxyModelsRead(60_000);
    ipc.agentModels.mockReturnValue(new Promise(() => {}));
    void loadProxyModels();
    await proxyModelsRead(5);
    expect(proxyModelsStore.getState().list.state).toBe("unread");
  });
});

describe("whether Claude Code can be started on a model", () => {
  it("knows it from the proxy's list", () => {
    const list = ready("gpt-6.1-sol", SONNET);
    expect(claudeLists("gpt-6.1-sol", list)).toBe(true);
    expect(claudeLists(`${SONNET}[1m]`, list)).toBe(true);
    expect(claudeLists(HAIKU, list)).toBe(false);
    // Claude Code's own words are its to read.
    expect(claudeLists("opus", list)).toBeUndefined();
    expect(claudeLists("sonnet[1m]", list)).toBeUndefined();
  });

  it("refuses only another maker's with no proxy, and nothing it cannot tell", () => {
    expect(claudeLists("gpt-6.1-sol", { state: "off" })).toBe(false);
    expect(claudeLists(HAIKU, { state: "off" })).toBeUndefined();
    expect(claudeLists("gpt-6.1-sol", { state: "unread" })).toBeUndefined();
    expect(claudeLists("gpt-6.1-sol", { state: "error", message: "" })).toBeUndefined();
  });

  it("sends a level back to Claude's own model once the proxy that had it is off", () => {
    modelRouterStore.setState({ levels: { claude: { moyen: { agent: "claude", model: "gpt-6.1-sol" } } } });
    on(ready("gpt-6.1-sol"));
    expect(teamRoute("claude", "moyen")).toEqual({ agent: "claude", model: "gpt-6.1-sol" });
    on({ state: "off" });
    expect(listedNow("claude", "C:/app", "gpt-6.1-sol")).toBe(false);
    expect(teamRoute("claude", "moyen")).toMatchObject({ agent: "claude", model: SONNET, fell: { why: "unlisted" } });
  });
});

describe("what a new chat starts on", () => {
  it("is the model named, with no proxy or on one that has it", () => {
    on({ state: "off" });
    expect(startable(SONNET)).toBe(SONNET);
    on(ready(SONNET, "gpt-6.1-sol"));
    expect(startable(SONNET)).toBe(SONNET);
    expect(startable("opus")).toBe("opus");
  });

  it("is the person's model for that level, else for medium work, where the proxy lacks it", () => {
    on(ready("gpt-6.1-sol", "gemini-3.8-flash"));
    expect(startable(HAIKU)).toBe(HAIKU);
    modelRouterStore.setState({ levels: { claude: { moyen: { agent: "claude", model: "gpt-6.1-sol" } } } });
    expect(startable(SONNET)).toBe("gpt-6.1-sol");
    expect(startable(HAIKU)).toBe("gpt-6.1-sol");
    modelRouterStore.setState({ levels: { claude: { moyen: { agent: "claude", model: "gpt-6.1-sol" }, faible: { agent: "claude", model: "gemini-3.8-flash" } } } });
    expect(startable(HAIKU)).toBe("gemini-3.8-flash");
  });

  it("names the levels the proxy has no model for", () => {
    const list = ready(SONNET, "gpt-6.1-sol");
    const levels = { claude: { eleve: { agent: "claude", model: "gpt-6.1-sol" }, extreme: { agent: "codex", model: "gpt-6.1-sol" } } } as const;
    expect(levelsMissing(levels, list)).toEqual([{ level: "faible", model: HAIKU }]);
    expect(levelsMissing(levels, { state: "off" })).toEqual([]);
  });
});
