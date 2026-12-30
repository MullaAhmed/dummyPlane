import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { allPicked, drafted, effortSaid, effortWord, listed, markedNow, optionsWith, readModels, switchesNow, type ModelNow, type Models, type Offered } from "./model";

const LEVELS = ["low", "medium", "high"];
const offered = (model: string, name: string, more: Partial<Offered> = {}): Offered => ({ model, name, levels: LEVELS, usual: "medium", switches: [], ...more });
const words = { effort: "Effort", efforts: { low: "Low", medium: "Medium", high: "High" }, switches: { fast: { name: "Fast", does: "" }, ultracode: { name: "Ultracode", does: "" }, thinking: { name: "Thinking", off: "No thinking", does: "" } } } as unknown as Models["words"];
const models: Models = {
  own: [offered("claude-opus-5-6", "Opus 5.6"), offered("claude-fable-5-2", "Fable 5.2", { switches: ["fast", "ultracode"] })],
  proxy: [offered("house/one", "house/one")],
  older: [offered("claude-opus-4-8", "Opus 4.8", { switches: ["fast"] })],
  searchFrom: 9,
  words,
};
const names = (rows: readonly Offered[]) => rows.map(({ name }) => name);

describe("the list", () => {
  it("is taken whole, or not at all: the page's own picker stands until then", () => {
    expect(readModels(models)).toBe(models);
    for (const said of [undefined, null, {}, { own: [], proxy: [], older: [] }, { ...models, older: undefined }]) expect(readModels(said)).toBeNull();
  });

  it("puts first, once, what a chat runs or ran on and no part has", () => {
    const strange = offered("claude-new-9", "New 9");
    expect(names(listed(models, [strange, strange, models.older[0]!], "").own)).toEqual(["New 9", "Opus 5.6", "Fable 5.2"]);
  });

  it("finds a model by its name or its id, in every part", () => {
    const found = listed(models, [], " OPUS");
    expect([names(found.own), names(found.proxy), names(found.older)]).toEqual([["Opus 5.6"], [], ["Opus 4.8"]]);
    expect(names(listed(models, [], "house/").proxy)).toEqual(["house/one"]);
  });
});

describe("a chat not started yet", () => {
  it("runs on what the page's draft holds, under the app's name for it", () => {
    const now = drafted(models, "claude-fable-5-2", "Claude Fable 5.2", [{ id: "effort", value: "high" }, { id: "fastMode", value: true }, { id: "ultracode", value: false }]);
    expect(now).toMatchObject({ name: "Fable 5.2", effort: "high", fast: true });
    expect(now).not.toHaveProperty("ultracode");
    expect(effortSaid(now, words)).toBe("Effort: High, Fast");
  });

  it("says the level the model runs at when the draft names none it has", () => {
    expect(drafted(models, "claude-opus-5-6", "claude-opus-5-6", [{ id: "effort", value: "default" }]).effort).toBe("medium");
    expect(drafted(models, "claude-opus-5-6", "claude-opus-5-6", null).effort).toBe("medium");
  });

  it("offers no level for a model the app does not know, called as the page calls it", () => {
    const now = drafted(models, "claude-new-9", "Claude New 9", []);
    expect(now).toMatchObject({ name: "New 9", levels: [] });
    expect(now).not.toHaveProperty("effort");
  });

  it("changes the one option picked, and keeps the others", () => {
    const options = [{ id: "contextWindow", value: "1m" }, { id: "effort", value: "low" }, { id: "fastMode", value: true }];
    expect(optionsWith(options, { effort: "high" })).toEqual([{ id: "contextWindow", value: "1m" }, { id: "fastMode", value: true }, { id: "effort", value: "high" }]);
    expect(optionsWith(options, { ultracode: true })).toEqual([...options, { id: "ultracode", value: true }]);
    expect(optionsWith(undefined, { fast: false })).toEqual([{ id: "fastMode", value: false }]);
  });
});

it("shows only the switches the model has, whatever the chat kept of another", () => {
  const now: ModelNow = { ...models.older[0]!, effort: "low", fast: true, ultracode: true };
  expect(switchesNow(now)).toEqual([{ name: "fast", on: true }]);
  expect(effortSaid(now, words)).toBe("Effort: Low, Fast");
});

it("says whether a model that takes no level thinks, which it does until it is told not to", () => {
  const haiku = offered("claude-haiku-4-5", "Haiku 4.5", { levels: [], usual: "", switches: ["thinking"] });
  const on = drafted({ ...models, older: [haiku] }, haiku.model, "Claude Haiku 4.5", null);
  expect([effortWord(on, words), effortSaid(on, words), switchesNow(on), markedNow(on)]).toEqual(["Thinking", "Thinking", [{ name: "thinking", on: true }], []]);
  const off = drafted({ ...models, older: [haiku] }, haiku.model, "Claude Haiku 4.5", optionsWith(null, { thinking: false }));
  expect([effortWord(off, words), effortSaid(off, words), switchesNow(off)]).toEqual(["No thinking", "No thinking", [{ name: "thinking", on: false }]]);
});

it("sends what was picked with these buttons, though the page's own list lacks it, and nothing of another provider's", () => {
  const picked = [{ id: "effort", value: "high" }, { id: "ultracode", value: true }, { id: "agent", value: "plan" }];
  expect(allPicked("claudeAgent", picked, [picked[0]!])).toEqual(picked.slice(0, 2));
  expect(allPicked("claudeAgent", picked.slice(1), undefined)).toEqual([picked[1]]);
  expect(allPicked("codex", picked, undefined)).toBeUndefined();
  expect(allPicked("claudeAgent", null, undefined)).toBeUndefined();
  const { edits } = JSON.parse(readFileSync("t3/manifest.json", "utf8")).patches["apps/web/src/components/chat/composerProviderState.tsx"];
  expect(edits.map(([, to]: [string, string]) => to).join("")).toContain("modelOptionsForDispatch: allPicked(");
});
