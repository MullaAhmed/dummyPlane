import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { modelSelection } from "@/engine/engine";
import { FakeConnection } from "@/engine/ported/fakeConnection";
import { engineModelsStore, followEngineModels, listedAs, modelsIn, runsAs, runsLabel, switchesOf, switchOn, switchOptions, windowNow, windowsOf } from "./engineModels";
import { effortLevelsShown, takesEffort } from "./modelEfforts";

vi.mock("@excalidraw/excalidraw", () => ({}));

const effort = (...levels: string[]) => ({ id: "effort", type: "select", options: levels.map((id) => ({ id })) });
const toggle = (id: string) => ({ id, type: "boolean" });
const windows = { id: "contextWindow", type: "select", options: [{ id: "200k", label: "200k", isDefault: true }, { id: "1m", label: "1M" }] };
/** As the engine words it: the same options of several models once, under a profile's name. */
const CONFIG = {
  modelCapabilityProfiles: { p0: [effort("default", "low", "medium", "high", "xhigh", "max", "ultrathink"), toggle("ultracode"), toggle("fastMode")] },
  providers: [
    { driver: "codex", models: [{ slug: "gpt-6.1-sol", capabilities: { optionDescriptors: [effort("low")] } }] },
    {
      driver: "claudeAgent",
      models: [
        { slug: "claude-fable-5-2", aliases: ["fable", "fable-5.2", 5], capabilities: { optionProfileId: "p0" } },
        { slug: "claude-opus-4-6", capabilities: { optionDescriptors: [effort("low", "medium", "high", "max"), toggle("fastMode"), windows] } },
        { slug: "claude-one-window", capabilities: { optionDescriptors: [{ ...windows, options: windows.options.slice(1) }] } },
        { slug: "claude-haiku-4-5", capabilities: { optionDescriptors: [toggle("thinking")] } },
        { slug: "claude-unsaid" },
        { slug: "gpt-6.1-sol", capabilities: { optionDescriptors: [effort("low")] } },
      ],
    },
    { driver: "claudeAgent", models: [{ slug: "claude-fable-5-2", capabilities: { optionDescriptors: [] } }] },
  ],
};
const known = () => engineModelsStore.setState({ models: modelsIn(CONFIG) });
afterEach(() => engineModelsStore.setState({ models: [] }));

it("reads each Claude model's levels, switches and choice of context window, its shared ones too, and leaves out what the engine says nothing of", () => {
  expect(modelsIn(CONFIG)).toEqual([
    { model: "claude-fable-5-2", aliases: ["fable", "fable-5.2"], levels: ["low", "medium", "high", "xhigh", "max"], switches: ["fast", "ultracode"] },
    { model: "claude-opus-4-6", levels: ["low", "medium", "high", "max"], switches: [], windows: [{ id: "200k", name: "200k", usual: true }, { id: "1m", name: "1M" }] },
    { model: "claude-one-window", levels: [], switches: [] },
    { model: "claude-haiku-4-5", levels: [], switches: ["thinking"] },
  ]);
  expect(modelsIn(undefined)).toEqual([]);
});

it("takes a model from the instance the engine looked at last: the first one's list is of before it had fetched its newest", () => {
  const list = (checkedAt: string, newest: string, ...others: string[]) => ({ driver: "claudeAgent", checkedAt, models: [newest, ...others].map((slug) => ({ slug, aliases: slug === newest ? ["opus"] : [], capabilities: { optionDescriptors: [effort("high"), ...(slug === newest ? [toggle("ultracode")] : [])] } })) });
  engineModelsStore.setState({ models: modelsIn({ providers: [list("2026-12-30T03:56:13.000Z", "claude-opus-5-5", "claude-opus-5-6"), list("2026-12-30T03:56:14.000Z", "claude-opus-5-6", "claude-opus-5-5")] }) });
  expect([runsAs("opus"), switchesOf("claude-opus-5-6"), switchesOf("claude-opus-5-5")]).toEqual(["claude-opus-5-6", ["ultracode"], []]);
});

it("follows the engine's list as it changes, and keeps the one it has when the engine does not answer or has none", async () => {
  const connection = new FakeConnection();
  const call = vi.spyOn(connection, "call");
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const heard = vi.fn();
  followEngineModels(connection);
  const off = engineModelsStore.subscribe(heard);
  const [stream] = connection.streams;
  expect([stream.tag, stream.payload]).toEqual(["subscribeServerConfig", { omitKeybindings: true }]);
  for (const config of [CONFIG, CONFIG, { providers: [] }]) stream.give({ type: "snapshot", config });
  expect(switchesOf("claude-fable-5-2")).toEqual(["fast", "ultracode"]);
  expect(heard).toHaveBeenCalledTimes(1);
  // What changed alone: of models, or of something else.
  for (const payload of [{ providers: [{ instanceId: "a", status: "ready" }] }, { settings: {} }]) stream.give({ type: "providerStatusDeltas", payload });
  expect(call).not.toHaveBeenCalled();
  call.mockResolvedValueOnce({ providers: [{ driver: "claudeAgent", models: [{ slug: "claude-new-9", capabilities: { optionDescriptors: [effort("high")] } }] }] });
  stream.give({ type: "providerStatusDeltas", payload: { providers: [{ instanceId: "a", models: [] }] } });
  await vi.waitFor(() => expect(engineModelsStore.getState().models.map(({ model }) => model)).toEqual(["claude-new-9"]));
  call.mockRejectedValueOnce(new Error("gone"));
  stream.give({ type: "providerStatuses", payload: { providers: [{ models: [] }] } });
  await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(1));
  expect(engineModelsStore.getState().models).toHaveLength(1);
  off();
  warn.mockRestore();
});

it("offers the levels the engine gives a model", () => {
  expect(effortLevelsShown(null, "claude-opus-4-6", false)).toHaveLength(5);
  known();
  expect(effortLevelsShown(null, "claude-opus-4-6", false)).toEqual(["low", "medium", "high", "max"]);
  expect(takesEffort("claude-haiku-4-5")).toBe(false);
});

it("sends Fast and Ultracode as chosen, and neither to a model known to lack it", () => {
  known();
  const sent = (model: string) => modelSelection(model, "i", "high", { fast: true, ultracode: false }).options;
  expect(sent("claude-fable-5-2")).toEqual([{ id: "effort", value: "high" }, { id: "fastMode", value: true }, { id: "ultracode", value: false }]);
  expect(sent("claude-opus-4-6")).toEqual([{ id: "effort", value: "high" }]);
  // One the engine does not name yet: it decides.
  expect(sent("claude-new-9-1")).toHaveLength(3);
  expect(modelSelection("claude-opus-4-6", "i", "high").options).toEqual([{ id: "effort", value: "high" }]);
});

it("neither offers Fast nor sends it for the models it comes to nothing on, whatever the engine's list says", () => {
  const lists = (...slugs: string[]) => modelsIn({ providers: [{ driver: "claudeAgent", models: slugs.map((slug) => ({ slug, capabilities: { optionDescriptors: [effort("high"), toggle("fastMode")] } })) }] });
  const [silent, heard] = [["claude-opus-4-7", "claude-opus-4-6", "claude-opus-4-5"], ["claude-fable-5-2", "claude-opus-5-5", "claude-opus-5", "claude-opus-4-8"]];
  const fast = (model: string) => modelSelection(model, "i", undefined, { fast: true }).options;
  for (const models of [[], lists(...silent, ...heard)]) {
    engineModelsStore.setState({ models });
    for (const model of silent) expect([switchesOf(model), fast(model)], model).toEqual([[], undefined]);
    for (const model of heard) expect(fast(model), model).toEqual([{ id: "fastMode", value: true }]);
  }
  expect(heard.map(switchesOf)).toEqual(heard.map(() => ["fast"]));
});

it("sends Haiku 4.5 its thinking as chosen, which is on where nothing was, and to no model that takes levels", () => {
  known();
  expect(modelSelection("claude-haiku-4-5", "i", "high", { thinking: false }).options).toEqual([{ id: "thinking", value: false }]);
  expect(modelSelection("claude-haiku-4-5", "i").options).toBeUndefined();
  expect(modelSelection("claude-fable-5-2", "i", undefined, { thinking: false }).options).toBeUndefined();
  expect([switchOn("thinking", undefined), switchOn("thinking", false), switchOn("fast", undefined)]).toEqual([true, false, false]);
});

it("sends the context window picked to a model that has it, and to no other", () => {
  known();
  const sent = (model: string, contextWindow: string) => modelSelection(model, "i", undefined, { contextWindow }).options;
  expect(sent("claude-opus-4-6", "1m")).toEqual([{ id: "contextWindow", value: "1m" }]);
  expect(sent("claude-opus-4-6", "2m")).toBeUndefined();
  expect(sent("claude-fable-5-2", "1m")).toBeUndefined();
  expect(windowNow(windowsOf("claude-opus-4-6"))).toBe("200k");
  expect(windowNow(windowsOf("claude-opus-4-6"), "1m")).toBe("1m");
});

it("knows an alias by the model the engine runs for it, and offers and sends what that one has", () => {
  // The engine's own list says which, not the newest one the app knows: it is what the engine looks "opus" up in.
  engineModelsStore.setState({ models: [{ model: "claude-opus-5-5", aliases: ["opus"], levels: ["low", "high"], switches: ["fast", "ultracode"] }, { model: "claude-opus-4-6", aliases: ["opus-4.6"], levels: ["high"], switches: ["fast"], windows: [{ id: "200k", name: "200k", usual: true }, { id: "1m", name: "1M" }] }] });
  expect([runsAs("opus"), runsLabel("opus"), listedAs("Opus"), runsAs("claude-opus-5-6")]).toEqual(["claude-opus-5-5", "Opus 5.5", "claude-opus-5-5", "claude-opus-5-6"]);
  expect(switchesOf("opus")).toEqual(["fast", "ultracode"]);
  expect(windowsOf("opus-4.6").map(({ id }) => id)).toEqual(["200k", "1m"]);
  expect(switchOptions("opus", { ultracode: false, contextWindow: "1m" })).toEqual([{ id: "ultracode", value: false }]);
  expect(effortLevelsShown(null, "opus", false)).toEqual(["low", "high"]);
  // Until the engine said its list.
  engineModelsStore.setState({ models: [] });
  expect(["opus", "sonnet", "haiku", "fable", "gpt-6.1-sol"].map(runsLabel)).toEqual(["Opus 5.6", "Sonnet 5.6", "Haiku 5.5", "Fable 5.2", "gpt-6.1-sol"]);
});

describe("a name that says its window", () => {
  const windows200 = [{ id: "200k", name: "200k", usual: true as const }, { id: "1m", name: "1M" }];
  const both = ["fast", "ultracode"] as const;
  beforeEach(() =>
    engineModelsStore.setState({
      models: [
        { model: "claude-opus-5-6", aliases: ["opus"], levels: ["low", "high"], switches: both },
        { model: "claude-sonnet-4-6", levels: ["low", "high"], switches: ["ultracode"], windows: windows200 },
        { model: "claude-opus-4-5", levels: ["low", "high"], switches: both },
        { model: "claude-next-9", levels: ["low", "high"], switches: both },
      ],
    }),
  );
  const sent = (model: string, switches = {}) => modelSelection(model, "i", "high", switches);
  const effortHigh = { id: "effort", value: "high" };

  it("is told as the plain one, with its switches, for a model that always holds 1M", () => {
    expect(switchesOf("opus[1m]")).toEqual(both);
    expect(sent("opus[1m]")).toEqual({ instanceId: "i", model: "opus", options: [effortHigh] });
    expect(sent("claude-opus-5-6[1M]", { ultracode: true })).toEqual({ instanceId: "i", model: "claude-opus-5-6", options: [effortHigh, { id: "ultracode", value: true }] });
    expect([runsLabel("opus[1m]"), listedAs("opus[1m]")]).toEqual(["Opus 5.6 · 1M", "opus[1m]"]);
  });

  it("is told as the plain one with that window picked, for a model with a choice, until another is picked", () => {
    const name = "claude-sonnet-4-6[1m]";
    expect(windowNow(windowsOf(name))).toBe("1m");
    expect(windowNow(windowsOf("claude-sonnet-4-6"))).toBe("200k");
    expect(sent(name)).toEqual({ instanceId: "i", model: "claude-sonnet-4-6", options: [effortHigh, { id: "contextWindow", value: "1m" }] });
    expect(sent(name, { contextWindow: undefined }).options).toContainEqual({ id: "contextWindow", value: "1m" });
    expect(sent(name, { contextWindow: "200k", ultracode: true }).options).toEqual([effortHigh, { id: "ultracode", value: true }, { id: "contextWindow", value: "200k" }]);
    // The row of windows says it.
    expect([runsLabel(name), listedAs(name)]).toEqual(["Sonnet 4.6", "claude-sonnet-4-6"]);
  });

  it("stays as it is, with a level alone, where the plain one would be another call or nobody knows", () => {
    for (const model of ["claude-opus-4-5[1m]", "claude-next-9[1m]", "opus[2m]"]) {
      expect([switchesOf(model), windowsOf(model), effortLevelsShown(null, model, false)], model).toEqual([[], [], ["low", "high"]]);
      expect(sent(model, { fast: true, ultracode: true, contextWindow: "200k" }), model).toEqual({ instanceId: "i", model, options: [effortHigh] });
    }
    engineModelsStore.setState({ models: [] });
    expect(sent("opus[1m]").model).toBe("opus[1m]");
  });
});
