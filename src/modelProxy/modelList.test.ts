import { expect, it, vi } from "vitest";
import type { EngineModel } from "@/agents/engineModels";
import { MODEL_CHOICES } from "@/mission/router";
import { matchingModels, modelList } from "./modelList";
import type { ProxyList } from "./models";

vi.mock("@excalidraw/excalidraw", () => ({}));

const FOUR = MODEL_CHOICES.map(({ modelLabel }) => modelLabel);
const engine: EngineModel[] = ["claude-opus-5-6", "claude-opus-4-8", "claude-fable-5"].map((model) => ({ model, levels: [], switches: [] }));
const names = (rows: readonly { modelLabel: string }[]) => rows.map(({ modelLabel }) => modelLabel);
const parts = ({ own, proxy, older }: ReturnType<typeof modelList>) => ({ own: names(own), proxy: names(proxy), older: names(older) });
const ready = (...listed: string[]): ProxyList => ({ state: "ready", names: listed });

it("lists the four by their plain names, then the engine's older ones", () => {
  expect(parts(modelList({ state: "off" }, engine))).toEqual({ own: FOUR, proxy: [], older: ["Opus 4.8", "Fable 5"] });
  expect(parts(modelList({ state: "unread" }, []))).toEqual({ own: FOUR, proxy: [], older: [] });
});

it("puts what runs and is on no list first, once, and never one that is on a list", () => {
  expect(parts(modelList({ state: "off" }, engine, ["claude-opus-5-5", "claude-opus-5-5", undefined, "claude-opus-4-8"])).own).toEqual(["Opus 5.5", ...FOUR]);
});

it("has one row for an alias and the model it runs, and one of its own for a name that says its window", () => {
  expect(parts(modelList({ state: "off" }, engine, ["opus", "claude-opus-5-6"])).own).toEqual(FOUR);
  expect(modelList({ state: "off" }, engine, ["opus[1m]"]).own[0]).toEqual({ model: "opus[1m]", modelLabel: "Opus 5.6 · 1M" });
});

it("keeps the proxy's others apart, and offers no older one it does not serve", () => {
  expect(parts(modelList(ready("gpt-6.1-sol", MODEL_CHOICES[2].model, "claude-opus-4-8"), engine))).toEqual({ own: [FOUR[2]], proxy: ["gpt-6.1-sol", "Opus 4.8"].sort(), older: [] });
});

it("finds a model by its name or its id, in every part", () => {
  const list = modelList({ state: "off" }, engine);
  expect(parts(matchingModels(list, " OPUS "))).toEqual({ own: ["Opus 5.6"], proxy: [], older: ["Opus 4.8"] });
  expect(parts(matchingModels(list, "fable-5-2")).own).toEqual(["Fable 5.2"]);
  expect(matchingModels(list, "")).toBe(list);
});
