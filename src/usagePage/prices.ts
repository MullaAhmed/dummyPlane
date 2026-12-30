import { createStore, useStore } from "zustand";
import type { EngineConnection } from "@/engine/connection";

/*
 * The person's own price of a model, where the engine knows none or knows another: kept in the engine's settings, by the
 * model's id, and applied to all it counted and will count. A model may also be counted as another one, at its price.
 */

export const PRICE_FIELDS = ["input", "output", "cacheRead", "cacheWrite"] as const;
export type PriceField = (typeof PRICE_FIELDS)[number];
/** The engine's own names of them (0.1.16). */
const WIRE: Record<PriceField, string> = {
  input: "inputCostPerMillionTokens",
  output: "outputCostPerMillionTokens",
  cacheRead: "cacheReadCostPerMillionTokens",
  cacheWrite: "cacheWriteCostPerMillionTokens",
};

/** US dollars for a million tokens. With no cache price, the engine takes the input's. */
export type Price = { input: number; output: number } & Partial<Record<"cacheRead" | "cacheWrite", number>>;

export interface ModelPrices {
  own: Readonly<Record<string, Price>>;
  /** A model's id, and the one it is counted as. */
  countedAs: Readonly<Record<string, string>>;
}

const object = (value: unknown): Record<string, unknown> => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const isPrice = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;

/** The prices in the engine's settings. */
export function readPrices(settings: unknown): ModelPrices {
  const { usagePriceOverrides, usageModelAliases } = object(settings);
  const own = Object.entries(object(usagePriceOverrides)).flatMap(([id, raw]): [string, Price][] => {
    const of = object(raw);
    const known = PRICE_FIELDS.flatMap((field) => (isPrice(of[WIRE[field]]) ? [[field, of[WIRE[field]] as number]] : []));
    const price = Object.fromEntries(known) as Partial<Price>;
    return price.input === undefined || price.output === undefined ? [] : [[id, price as Price]];
  });
  const countedAs = Object.entries(object(usageModelAliases)).filter((entry): entry is [string, string] => typeof entry[1] === "string" && entry[1] !== "");
  return { own: Object.fromEntries(own), countedAs: Object.fromEntries(countedAs) };
}

/** What the person writes in the dialog. */
export type PriceDraft = Record<PriceField | "countedAs", string>;

const has = (record: Readonly<Record<string, unknown>>, id: string) => Object.hasOwn(record, id);

/** The dialog's fields for a model, by its ids: a row of the page may stand for a model under two (a dated name). */
export function draftOf(ids: readonly string[], prices: ModelPrices): PriceDraft {
  const priced = ids.find((id) => has(prices.own, id));
  const price = priced === undefined ? undefined : prices.own[priced];
  const counted = ids.find((id) => has(prices.countedAs, id));
  const text = (field: PriceField) => price?.[field]?.toString() ?? "";
  return { input: text("input"), output: text("output"), cacheRead: text("cacheRead"), cacheWrite: text("cacheWrite"), countedAs: counted === undefined ? "" : prices.countedAs[counted] };
}

/** Whether the person set anything for this model. */
export const isOwn = (ids: readonly string[], prices: ModelPrices): boolean => ids.some((id) => has(prices.own, id) || has(prices.countedAs, id));

/** What the engine's settings are to change: null takes an entry out. */
export interface PricePatch {
  usagePriceOverrides?: Record<string, Record<string, number> | null>;
  usageModelAliases?: Record<string, string | null>;
}

/** Why a draft cannot be saved: a price that is needed is missing, one is no number, or the model would be counted as itself, straight or in a circle. */
export type PriceWrong = "missing" | "number" | "circle";

/** "3", "0.25", "0,25", "3e-1"; null for what is no price. */
function numberOf(text: string): number | null {
  const raw = text.trim().replace(",", ".");
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(raw)) return null;
  const value = Number(raw);
  return isPrice(value) ? value : null;
}

/** Whether `id` ends up counted as one of `ids`. */
function leadsBack(id: string, ids: readonly string[], countedAs: ModelPrices["countedAs"]): boolean {
  const seen = new Set<string>();
  for (let at: string | undefined = id; at !== undefined && !seen.has(at); at = has(countedAs, at) ? countedAs[at] : undefined) {
    if (ids.includes(at)) return true;
    seen.add(at);
  }
  return false;
}

const forEach = <T,>(ids: readonly string[], value: T): Record<string, T> => Object.fromEntries(ids.map((id) => [id, value]));

/** The change a draft asks for, on every id of the model. */
export function priceChange(ids: readonly string[], draft: PriceDraft, prices: ModelPrices): { patch: PricePatch } | { wrong: PriceWrong } {
  const counted = draft.countedAs.trim();
  if (counted !== "") {
    if (leadsBack(counted, ids, prices.countedAs)) return { wrong: "circle" };
    const priced = ids.filter((id) => has(prices.own, id));
    return { patch: { usageModelAliases: forEach(ids, counted), ...(priced.length > 0 ? { usagePriceOverrides: forEach(priced, null) } : {}) } };
  }
  if (draft.input.trim() === "" || draft.output.trim() === "") return { wrong: "missing" };
  const price: Record<string, number> = {};
  for (const field of PRICE_FIELDS) {
    if (draft[field].trim() === "") continue;
    const value = numberOf(draft[field]);
    if (value === null) return { wrong: "number" };
    price[WIRE[field]] = value;
  }
  const was = ids.filter((id) => has(prices.countedAs, id));
  return { patch: { usagePriceOverrides: forEach(ids, price), ...(was.length > 0 ? { usageModelAliases: forEach(was, null) } : {}) } };
}

/** Back to the price the engine knows. */
export function usualPrice(ids: readonly string[], prices: ModelPrices): PricePatch {
  const priced = ids.filter((id) => has(prices.own, id));
  const counted = ids.filter((id) => has(prices.countedAs, id));
  return { ...(priced.length > 0 ? { usagePriceOverrides: forEach(priced, null) } : {}), ...(counted.length > 0 ? { usageModelAliases: forEach(counted, null) } : {}) };
}

/** Null until the engine's settings were read. */
export const priceStore = createStore<{ prices: ModelPrices | null }>()(() => ({ prices: null }));
export const usePrices = (): ModelPrices | null => useStore(priceStore, (s) => s.prices);

export async function loadPrices(connection: EngineConnection): Promise<void> {
  const settings = await connection.call("server.getSettings", {});
  priceStore.setState({ prices: readPrices(settings) });
}

export async function savePrices(connection: EngineConnection, patch: PricePatch): Promise<void> {
  await connection.call("server.updateSettings", { patch });
  await loadPrices(connection);
}
