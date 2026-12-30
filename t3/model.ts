// The model and the effort of a chat, in the page: the app's own list, names and words (src/chat/client/models.ts), over what
// the page keeps. A pick for a chat with a card goes to the app, which does what the card does, and the page shows what the app
// says the chat runs on. A chat not started yet is the page's own draft: the same two buttons then read and write that.

/** `thinking`: of a model that takes no level, in the levels' place. */
export type ModelSwitch = "fast" | "ultracode" | "thinking";
/** One a model can hold, where it has more than one. `usual`: the one it has with none picked. */
export type ContextWindow = { id: string; name: string; usual?: true };
export type Offered = { model: string; name: string; levels: string[]; usual: string; switches: ModelSwitch[]; windows?: ContextWindow[] };
/** `works`: the chat is at work, and a pick counts from the next message. `thinking`: absent, it thinks. */
export type ModelNow = Offered & { effort?: string; fast?: boolean; ultracode?: boolean; thinking?: boolean; contextWindow?: string; works?: boolean };
/** One pick: a model, a level, a switch, or a context window. */
export type ModelChange = { model?: string; effort?: string; fast?: boolean; ultracode?: boolean; thinking?: boolean; contextWindow?: string };
export type ModelWords = {
  model: string;
  modelHint: string;
  modelLater: string;
  proxyModels: string;
  olderModels: string;
  searchModels: string;
  noModel: string;
  effort: string;
  effortHint: string;
  effortLater: string;
  switches: Record<"fast" | "ultracode" | "contextWindow", { name: string; does: string }> & { thinking: { name: string; off: string; does: string } };
  efforts: Record<string, string>;
  failed: string;
};
export type Models = { own: Offered[]; proxy: Offered[]; older: Offered[]; searchFrom: number; words: ModelWords };
export type Option = { id: string; value: string | boolean };

/** The engine's own names of a selection's options. */
const OPTIONS = { effort: "effort", fast: "fastMode", ultracode: "ultracode", thinking: "thinking", contextWindow: "contextWindow" } as const;

/** Whether the app said its list whole: until then the page keeps its own picker. */
export const readModels = (said: unknown): Models | null => {
  const models = said as Partial<Models> | null | undefined;
  return models && [models.own, models.proxy, models.older].every(Array.isArray) && typeof models.words?.effort === "string" ? (models as Models) : null;
};

const everyOf = ({ own, proxy, older }: Models) => [...own, ...proxy, ...older];

/** What a chat the app has no card of runs on: the page's own `model` and `options`. `name`: what the page calls it. */
export function drafted(models: Models, model: string, name: string, options: readonly Option[] | null | undefined): ModelNow {
  const listed = everyOf(models).find((one) => one.model === model) ?? { model, name: name.replace(/^Claude /, ""), levels: [], usual: "", switches: [] };
  const value = (id: string) => options?.find((one) => one.id === id)?.value;
  const picked = value(OPTIONS.effort);
  const effort = typeof picked === "string" && listed.levels.includes(picked) ? picked : listed.usual;
  const windows = listed.windows ?? [];
  const held = windows.find(({ id }) => id === value(OPTIONS.contextWindow)) ?? windows.find(({ usual }) => usual) ?? windows[0];
  return { ...listed, ...(held ? { contextWindow: held.id } : {}), ...(listed.levels.length > 0 ? { effort } : {}), ...(value(OPTIONS.fast) === true ? { fast: true } : {}), ...(value(OPTIONS.ultracode) === true ? { ultracode: true } : {}), ...(value(OPTIONS.thinking) === false ? { thinking: false } : {}) };
}

/** `options` with `change` in it, a level, a switch or a context window: the rest as it was. */
export function optionsWith(options: readonly Option[] | null | undefined, change: ModelChange): Option[] {
  const changed = (Object.keys(OPTIONS) as (keyof typeof OPTIONS)[]).flatMap((key) => (change[key] === undefined ? [] : [{ id: OPTIONS[key], value: change[key]! }]));
  return [...(options ?? []).filter(({ id }) => !changed.some((one) => one.id === id)), ...changed];
}

/**
 * What is sent with a message: `known`, what the page kept of `picked` by its own list of the model's options, and what that
 * list has not. The page asks one instance of the engine's, whose list may be older than the one the buttons show; the app,
 * which starts the chat, sends on what the model takes (src/agents/engineModels.ts).
 */
export function allPicked(provider: string, picked: readonly Option[] | null | undefined, known: readonly Option[] | undefined): readonly Option[] | undefined {
  if (provider !== "claudeAgent") return known;
  const ours: readonly string[] = Object.values(OPTIONS);
  const left = (picked ?? []).filter(({ id }) => ours.includes(id) && !known?.some((one) => one.id === id));
  return left.length > 0 ? [...(known ?? []), ...left] : known;
}

/**
 * The list as it is drawn: `held`, what the chat runs on and what it ran on when the picker was first drawn, before the
 * others when no part has them; then what `query` finds, by name or id.
 */
export function listed(models: Models, held: readonly Offered[], query: string): Pick<Models, "own" | "proxy" | "older"> {
  const known = new Set(everyOf(models).map(({ model }) => model));
  const besides = held.filter(({ model }, at) => !known.has(model) && held.findIndex((one) => one.model === model) === at);
  const wanted = query.trim().toLowerCase();
  const found = (rows: readonly Offered[]) => (wanted ? rows.filter(({ model, name }) => `${name}\n${model}`.toLowerCase().includes(wanted)) : [...rows]);
  return { own: found([...besides, ...models.own]), proxy: found(models.proxy), older: found(models.older) };
}

/** Those of the switches its model has, each with whether it is on. */
export const switchesNow = (now: ModelNow): { name: ModelSwitch; on: boolean }[] => now.switches.map((name) => ({ name, on: now[name] ?? name === "thinking" }));

/** The words on the effort button: the level, or, for a model that takes none, whether it thinks. */
export const effortWord = (now: ModelNow, words: ModelWords): string =>
  now.levels.length > 0 ? (words.efforts[now.effort ?? ""] ?? now.effort ?? "") : now.thinking === false ? words.switches.thinking.off : words.switches.thinking.name;

/** Those the button marks: on, and not said by its words. */
export const markedNow = (now: ModelNow): ModelSwitch[] => switchesNow(now).flatMap(({ name, on }) => (on && name !== "thinking" ? [name] : []));

/** The effort button's name, as the card's: "Effort: High, Fast", or "No thinking". */
export const effortSaid = (now: ModelNow, words: ModelWords): string =>
  now.levels.length > 0 ? `${words.effort}: ${[effortWord(now, words), ...markedNow(now).map((name) => words.switches[name].name)].join(", ")}` : effortWord(now, words);
