import { toast } from "sonner";
import { create } from "zustand";
import { messages } from "@/i18n";
import { logError, toastError } from "@/lib/errorToast";
import { showWaitToast, sweepQuestionToasts } from "@/mission/missionToasts";
import { openSettings } from "@/settings/settingsStore";
import { listPlugins, runPluginAction, type PluginAction, type PluginCli, type PluginResult, type PluginsList, type Where } from "./ipc";
import { pluginsMessages } from "./messages";
import { notePluginChange } from "./pluginRestart";

/*
 * The plugins as Settings › Plugins shows them, per CLI, project and account, and the one change a CLI may have under
 * way. It lives outside the section: a change goes on when the person leaves the page, and a toast then says how it
 * ended. The lists are read again after each change and whenever the section opens, since a session or a terminal may
 * change them at any time.
 */

export const placeKey = ({ cli, projectId, configDir }: Where) => [cli, projectId ?? "", configDir ?? ""].join("\n");

export type PluginsEntry =
  | { status: "loading"; list?: PluginsList }
  | { status: "ready"; list: PluginsList }
  | { status: "error"; error: unknown; list?: PluginsList };

/** A change that did not go through, said on the page of what it was about. */
export interface PluginProblem {
  action: PluginAction;
  result: Exclude<PluginResult, { status: "done" }>;
}

/** What a change is about: a plugin's id, a marketplace's name, or the field of a new one. */
export const ADD_MARKETPLACE = "+marketplace";
export const subjectOf = (action: PluginAction): string =>
  action.do === "addMarketplace" ? ADD_MARKETPLACE : action.do === "updateMarketplace" || action.do === "removeMarketplace" ? action.name : action.id;

interface PluginsState {
  /** The CLI whose plugins the page shows; null: the first installed. */
  cli: PluginCli | null;
  /** A plugin another page asked to be shown (`showPlugin`): read once, by the list that opens. */
  asked: { id: string; name: string } | null;
  byPlace: Record<string, PluginsEntry>;
  /** The change under way, per CLI: one at a time, they rewrite the same files. */
  busy: Partial<Record<PluginCli, PluginAction>>;
  problem: Partial<Record<PluginCli, PluginProblem>>;
  /** Bumped by each change: what was read of the marketplaces before it is read again. */
  changes: number;
  /** The section is on screen: it says a problem itself. */
  shown: boolean;
  load: (where: Where) => Promise<void>;
  /** Runs a change, unless one is under way for the CLI; the lists are read again before it counts as over. `change`: what runs it. */
  run: (where: Where, action: PluginAction, change?: typeof runPluginAction) => Promise<PluginResult | null>;
  clearProblem: (cli: PluginCli) => void;
}

/** The read still running per place: a later one wins, an earlier answer is dropped. */
const reads = new Map<string, number>();

/** The name a person knows a plugin by: its id without its marketplace, unless the list knows better. */
export const nameOf = (id: string, list: PluginsList | undefined): string => list?.plugins.find((p) => p.id === id)?.name ?? id.split("@")[0];

export const usePlugins = create<PluginsState>()((set, get) => ({
  cli: null,
  asked: null,
  byPlace: {},
  busy: {},
  problem: {},
  changes: 0,
  shown: false,
  load: async (where) => {
    const key = placeKey(where);
    const ticket = (reads.get(key) ?? 0) + 1;
    reads.set(key, ticket);
    const put = (entry: PluginsEntry) => set((s) => ({ byPlace: { ...s.byPlace, [key]: entry } }));
    const previous = get().byPlace[key]?.list;
    put({ status: "loading", list: previous });
    try {
      const list = await listPlugins(where);
      if (reads.get(key) === ticket) put({ status: "ready", list });
    } catch (error) {
      if (reads.get(key) === ticket) put({ status: "error", error, list: previous });
    }
  },
  run: async (where, action, change = runPluginAction) => {
    const { cli } = where;
    if (get().busy[cli]) return null;
    set((s) => ({ busy: { ...s.busy, [cli]: action }, problem: { ...s.problem, [cli]: undefined } }));
    const name = nameOf(subjectOf(action), get().byPlace[placeKey(where)]?.list);
    let result: PluginResult;
    try {
      result = await change(where, action);
    } catch (error) {
      result = { status: "failed", reason: "other", message: error instanceof Error ? error.message : String(error) };
    }
    // A failed change may have done part of its work (one install of two removed): the lists are read either way.
    await get().load(where);
    set((s) => ({
      busy: { ...s.busy, [cli]: undefined },
      problem: { ...s.problem, [cli]: result.status === "done" ? undefined : { action, result } },
      changes: s.changes + 1,
    }));
    if (result.status === "done") {
      sayDone(name, action, result);
      if (changesSessions(action, result)) notePluginChange(where, onlyHere(action));
    } else {
      // The page shows the first line of what the CLI said; the log keeps it all.
      if (result.status === "failed") logError(failedTitle(name, action), result.message);
      if (!get().shown) sayFailed(name, action, result, cli);
    }
    return result;
  },
  clearProblem: (cli) => set((s) => ({ problem: { ...s.problem, [cli]: undefined } })),
}));

/** Whether a running agent's plugins are no longer those of its next start. */
const changesSessions = (action: PluginAction, result: Extract<PluginResult, { status: "done" }>) =>
  action.do === "update" ? result.updated !== false : action.do !== "addMarketplace" && action.do !== "updateMarketplace";

/** A change of this project's own state or installs: the other projects' agents load what they did. */
const onlyHere = (action: PluginAction): boolean =>
  action.do === "switch" || action.do === "install" ? action.place === "here" : action.do === "update" || action.do === "remove" ? !action.places.includes("everywhere") : false;

function sayDone(name: string, action: PluginAction, result: Extract<PluginResult, { status: "done" }>) {
  const t = messages(pluginsMessages);
  const d = t.done;
  switch (action.do) {
    case "switch":
      // The switch that moved says it.
      return;
    case "install":
      return void toast.success(d.installed(name), result.unsetOptions ? { description: d.unset(result.unsetOptions) } : undefined);
    case "update":
      return void (result.updated === false ? toast.info(d.upToDate(name)) : toast.success(d.updated(name, result.version)));
    case "remove":
      return void toast.success(d.removed(name));
    case "addMarketplace":
      return void toast.success(d.marketplaceAdded(result.marketplace ?? action.source));
    case "updateMarketplace":
      return void toast.success(d.marketplaceUpdated(action.name));
    case "removeMarketplace":
      return void toast.success(d.marketplaceRemoved(action.name));
  }
}

/** What failed, in the app's words. */
export function failedTitle(name: string, action: PluginAction): string {
  const f = messages(pluginsMessages).failed;
  switch (action.do) {
    case "switch":
      return action.on ? f.on(name) : f.off(name);
    case "addMarketplace":
      return f.addMarketplace;
    case "updateMarketplace":
      return f.updateMarketplace(action.name);
    case "removeMarketplace":
      return f.removeMarketplace(action.name);
    default:
      return f[action.do](name);
  }
}

/** Settings › Plugins on the Claude Code plugin `id`; not installed, on the search with `name` typed. */
export function showPlugin(id: string, name: string) {
  usePlugins.setState({ cli: "claude", asked: { id, name } });
  void openSettings("plugins");
}

function sayFailed(name: string, action: PluginAction, result: Exclude<PluginResult, { status: "done" }>, cli: PluginCli) {
  const t = messages(pluginsMessages);
  if (result.status === "needsTerminal") {
    // It waits for the person: the toast stays until they are on the page that says it, or the change is another one.
    const stands = () => !usePlugins.getState().shown && usePlugins.getState().problem[cli]?.action === action;
    showWaitToast(`plugin-terminal:${cli}`, t.goAhead(name), stands, { description: t.goAheadNext, action: { label: t.showPage, onClick: () => void openSettings("plugins") } });
    const stop = usePlugins.subscribe(() => {
      if (stands()) return;
      stop();
      sweepQuestionToasts();
    });
  } else toastError(failedTitle(name, action), { next: t.failedNext[result.reason] });
}
