import { afterEach, expect, it, vi } from "vitest";
import { modelSelection } from "@/engine/engine";
import { engineModelsStore, modelsIn, readEngineModels, switchesOf } from "./engineModels";
import { effortLevelsShown, takesEffort } from "./modelEfforts";

vi.mock("@excalidraw/excalidraw", () => ({}));

const effort = (...levels: string[]) => ({ id: "effort", type: "select", options: levels.map((id) => ({ id })) });
const toggle = (id: string) => ({ id, type: "boolean" });
/** As the engine words it: the same options of several models once, under a profile's name. */
const CONFIG = {
  modelCapabilityProfiles: { p0: [effort("default", "low", "medium", "high", "xhigh", "max", "ultrathink"), toggle("ultracode"), toggle("fastMode")] },
  providers: [
    { driver: "codex", models: [{ slug: "gpt-6.1-sol", capabilities: { optionDescriptors: [effort("low")] } }] },
    {
      driver: "claudeAgent",
      models: [
        { slug: "claude-fable-5-2", capabilities: { optionProfileId: "p0" } },
        { slug: "claude-opus-4-6", capabilities: { optionDescriptors: [effort("low", "medium", "high", "max"), toggle("fastMode")] } },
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

it("reads each Claude model's levels and switches, its shared ones too, and leaves out what the engine says nothing of", () => {
  expect(modelsIn(CONFIG)).toEqual([
    { model: "claude-fable-5-2", levels: ["low", "medium", "high", "xhigh", "max"], switches: ["fast", "ultracode"] },
    { model: "claude-opus-4-6", levels: ["low", "medium", "high", "max"], switches: ["fast"] },
    { model: "claude-haiku-4-5", levels: [], switches: [] },
  ]);
  expect(modelsIn(undefined)).toEqual([]);
});

it("keeps the list it has when the engine does not answer, or answers with none", async () => {
  known();
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  await readEngineModels({ call: () => Promise.reject(new Error("gone")) });
  await readEngineModels({ call: <T,>() => Promise.resolve({} as T) });
  expect(switchesOf("claude-opus-4-6")).toEqual(["fast"]);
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
  expect(sent("claude-fable-5-2[1m]")).toEqual([{ id: "effort", value: "high" }, { id: "fastMode", value: true }, { id: "ultracode", value: false }]);
  expect(sent("claude-opus-4-6")).toEqual([{ id: "effort", value: "high" }, { id: "fastMode", value: true }]);
  // One the engine does not name yet: it decides.
  expect(sent("claude-new-9-1")).toHaveLength(3);
  expect(modelSelection("claude-opus-4-6", "i", "high").options).toEqual([{ id: "effort", value: "high" }]);
});
