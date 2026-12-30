// What a new chat runs on, in the page: the model and the effort the app starts one on in its project, as from the canvas
// (src/engine/startMode.ts startOf, told by src/chat/client/starts.ts). The page only shows them: a chat nobody picked a model or
// a level for is launched with a mark in place of a pick (`asStarted`), and the app then starts it on its own, read at that
// moment. What the person picks in the page's fields is a pick, and wins.

/** As the app says it: `slug`, the model by its id; `name`, as the app writes it; `contextWindow`, one that comes with its name. */
export type Start = { slug: string; name: string; effort?: string; contextWindow?: string };
type Option = { id: string; value: string | boolean };
export type Selection = { instanceId: string; model: string; options?: readonly Option[] };

/** The app reads this option as "nobody picked" (src/engine/clientGate.ts AS_STARTED); no provider has one of that name. */
export const AS_STARTED = "dp-start";
/** The engine's own Claude, which the page picks for on a new chat: the app puts it on its kit. */
const CLAUDE = "claudeAgent";

const read = (said: unknown): Start | null => {
  const { slug, name, effort, contextWindow } = (said ?? {}) as Record<string, unknown>;
  if (typeof slug !== "string" || !slug || typeof name !== "string") return null;
  return { slug, name: name || slug, ...(typeof effort === "string" ? { effort } : {}), ...(typeof contextWindow === "string" ? { contextWindow } : {}) };
};

/** What the app said, kept: the same objects until it says others, as the page draws again on another one. */
export function newModels() {
  let said = "";
  let starts = new Map<string, Start>();
  let shown = new Map<string, Selection>();
  let models: readonly Start[] = [];
  return {
    /** By the page's own project ids. True when it says something else than before. */
    take(message: unknown): boolean {
      const next = JSON.stringify(message ?? {});
      if (next === said || typeof message !== "object") return false;
      said = next;
      starts = new Map(Object.entries(message ?? {}).flatMap(([project, one]) => (read(one) ? [[project, read(one)!] as const] : [])));
      shown = new Map(
        [...starts].map(([project, { slug, effort, contextWindow }]) => {
          const options = Object.entries({ effort, contextWindow }).flatMap(([id, value]) => (value ? [{ id, value }] : []));
          return [project, { instanceId: CLAUDE, model: slug, ...(options.length > 0 ? { options } : {}) }];
        }),
      );
      models = [...new Map([...starts.values()].map((one) => [one.slug, one])).values()];
      return true;
    },
    /** What a new chat of `project` is shown on: null until the app said, and outside dummyPlane. */
    of: (project: string | null): Selection | null => (project === null ? null : (shown.get(project) ?? null)),
    /** The models it starts one on, for the page's list. */
    models: (): readonly Start[] => models,
  };
}

/** `selection`, of a chat nobody picked it for. */
export const asStarted = (selection: Selection): Selection => ({ instanceId: selection.instanceId, model: selection.model, options: [{ id: AS_STARTED, value: true }] });
