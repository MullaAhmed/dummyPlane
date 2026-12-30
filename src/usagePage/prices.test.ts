import { describe, expect, it } from "vitest";
import { draftOf, isOwn, priceChange, readPrices, usualPrice, type ModelPrices, type PriceDraft } from "./prices";

const NONE: ModelPrices = { own: {}, countedAs: {} };
const draft = (more: Partial<PriceDraft> = {}): PriceDraft => ({ input: "", output: "", cacheRead: "", cacheWrite: "", countedAs: "", ...more });
const wire = (input: number, output: number, more: Record<string, number> = {}) => ({ inputCostPerMillionTokens: input, outputCostPerMillionTokens: output, ...more });

describe("readPrices", () => {
  it("reads the person's prices and what is counted as another, and nothing it cannot read", () => {
    const settings = { usagePriceOverrides: { a: wire(1, 2, { cacheReadCostPerMillionTokens: 0 }), b: { inputCostPerMillionTokens: 1 }, c: 3 }, usageModelAliases: { d: "a", e: "" } };
    expect(readPrices(settings)).toEqual({ own: { a: { input: 1, output: 2, cacheRead: 0 } }, countedAs: { d: "a" } });
    expect(readPrices(null)).toEqual(NONE);
  });
});

describe("priceChange", () => {
  it("is the same price on every id of the model; a cache price left blank is not written, a free one is", () => {
    expect(priceChange(["m", "m-20261001"], draft({ input: "3", output: "0,25", cacheWrite: "0" }), NONE)).toEqual({
      patch: { usagePriceOverrides: { m: wire(3, 0.25, { cacheWriteCostPerMillionTokens: 0 }), "m-20261001": wire(3, 0.25, { cacheWriteCostPerMillionTokens: 0 }) } },
    });
  });

  it("says what is missing and what is no price", () => {
    expect(priceChange(["m"], draft({ input: "3" }), NONE)).toEqual({ wrong: "missing" });
    for (const bad of ["-1", "abc", "1 2", "1.2.3"]) expect(priceChange(["m"], draft({ input: "1", output: bad }), NONE), bad).toEqual({ wrong: "number" });
  });

  it("counts a model as another, its own price gone; a price written later takes it back", () => {
    const own: ModelPrices = { own: { m: { input: 1, output: 2 } }, countedAs: {} };
    expect(priceChange(["m"], draft({ countedAs: " other " }), own)).toEqual({ patch: { usageModelAliases: { m: "other" }, usagePriceOverrides: { m: null } } });
    expect(priceChange(["m"], draft({ input: "1", output: "2" }), { own: {}, countedAs: { m: "other" } })).toEqual({ patch: { usagePriceOverrides: { m: wire(1, 2) }, usageModelAliases: { m: null } } });
  });

  it("never counts a model as itself, straight or in a circle", () => {
    expect(priceChange(["m"], draft({ countedAs: "m" }), NONE)).toEqual({ wrong: "circle" });
    expect(priceChange(["m"], draft({ countedAs: "a" }), { own: {}, countedAs: { a: "b", b: "m" } })).toEqual({ wrong: "circle" });
    // A circle that is none of its own is the engine's to ignore.
    expect(priceChange(["m"], draft({ countedAs: "a" }), { own: {}, countedAs: { a: "b", b: "a" } })).toHaveProperty("patch");
  });
});

it("fills the dialog with what is set, under whichever id, and takes it all back at once", () => {
  const prices: ModelPrices = { own: { "m-20261001": { input: 1, output: 2, cacheRead: 0.1 } }, countedAs: { n: "m" } };
  expect(draftOf(["m", "m-20261001"], prices)).toEqual(draft({ input: "1", output: "2", cacheRead: "0.1" }));
  expect(draftOf(["n"], prices)).toEqual(draft({ countedAs: "m" }));
  expect([isOwn(["m", "m-20261001"], prices), isOwn(["n"], prices), isOwn(["m"], prices)]).toEqual([true, true, false]);
  expect(usualPrice(["m", "m-20261001"], prices)).toEqual({ usagePriceOverrides: { "m-20261001": null } });
  expect(usualPrice(["n"], prices)).toEqual({ usageModelAliases: { n: null } });
});
