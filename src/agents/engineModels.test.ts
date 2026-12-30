import { afterEach, expect, it, vi } from "vitest";
import { modelSelection } from "@/engine/engine";
import { engineModelsStore, listedAs, modelsIn, readEngineModels, runsAs, runsLabel, switchesOf, switchOn, switchOptions, windowNow, windowsOf } from "./engineModels";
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

it("keeps the list it has when the engine does not answer, or answers with none", async () => {
  known();
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  await readEngineModels({ call: () => Promise.reject(new Error("gone")) });
  await readEngineModels({ call: <T,>() => Promise.resolve({} as T) });
  expect(switchesOf("claude-fable-5-2")).toEqual(["fast", "ultracode"]);
  expect(warn).toHaveBeenCalledTimes(1);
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

it("offers a name that says its window its levels alone, as the engine drops the rest of it, and says that window", () => {
  known();
  for (const model of ["fable[1m]", "claude-fable-5-2[1M]", "claude-opus-4-6[1m]"]) {
    expect([switchesOf(model), windowsOf(model)], model).toEqual([[], []]);
    expect(switchOptions(model, { fast: true, ultracode: true, contextWindow: "200k" }), model).toEqual([]);
    expect(modelSelection(model, "i", "high").options, model).toEqual([{ id: "effort", value: "high" }]);
  }
  expect([runsLabel("fable[1m]"), listedAs("fable[1m]"), runsLabel("claude-opus-4-6[1m]")]).toEqual(["Fable 5.2 · 1M", "fable[1m]", "Opus 4.6 · 1M"]);
});
