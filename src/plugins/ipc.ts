import { call } from "@/ipc/invoke";

/*
 * The plugins of the CLIs that have some, through Rust's `agents/plugins.rs`: what is installed and what it brings, the
 * catalogue of their marketplaces, and the changes, each one the CLI's own command (docs/design/plugins.md). Every name
 * is checked again there. The texts (names, descriptions, the CLI's messages) are other people's: plain text only.
 */

/** The CLIs whose plugins this page manages. */
export const PLUGIN_CLIS = ["claude", "codex"] as const;
export type PluginCli = (typeof PLUGIN_CLIS)[number];

/** What a plugin can bring, in the order the page says it. */
export const BRINGS = ["skills", "commands", "agents", "servers", "hooks", "languageServers", "outputStyles"] as const;
export type BringsKind = (typeof BRINGS)[number];

export interface BroughtItem {
  name: string;
  description?: string;
}

export interface Brings {
  kind: BringsKind;
  items: BroughtItem[];
}

/**
 * Where a plugin is installed or switched: for every project (`user`), for this one alone and only for the person
 * (`local`), or by the project's shared settings (`project`), which the page shows and never writes.
 */
export type PluginPlace = "everywhere" | "here" | "shared";

export interface InstalledPlugin {
  /** `name@marketplace`. */
  id: string;
  name: string;
  marketplace: string;
  version?: string;
  description?: string;
  /** `here`: it counts in this project; `elsewhere`: only other projects have it; `builtIn`: it comes with the CLI. */
  group: "here" | "elsewhere" | "builtIn";
  /** On in this project, whatever decides it. */
  on: boolean;
  /** What decides `on`; absent: no settings file says anything. */
  decidedBy?: PluginPlace;
  /** The person's own default for every project; absent: none, or not installed for every project. */
  onEverywhere?: boolean;
  /** Where it is installed for this project (one per install that counts here). */
  installs: PluginPlace[];
  /** The folders of the other projects it is installed for. */
  otherProjects: string[];
  /** Only the kinds it brings something of. */
  brings: Brings[];
  /** ISO dates, as the CLI gives them. */
  installedAt?: string;
  updatedAt?: string;
  folder?: string;
  /** What it saved on this PC, in bytes; 0: nothing, or unknown. */
  dataBytes: number;
  /** It has options of its own to fill in (`userConfig`). */
  hasOptions: boolean;
  can: { switchHere: boolean; switchEverywhere: boolean; update: boolean; remove: boolean };
}

export interface Marketplace {
  name: string;
  /** `owner/repo`, an address or a folder, as the CLI keeps it; absent for one that comes with the CLI. */
  source?: string;
  /** Its page on the web, when its source is a public address. */
  url?: string;
  /** It can be updated and removed: not one that comes with the CLI. */
  own: boolean;
}

export interface PluginsList {
  plugins: InstalledPlugin[];
  marketplaces: Marketplace[];
}

export interface AvailablePlugin {
  id: string;
  name: string;
  marketplace: string;
  description?: string;
  version?: string;
  /** Where its files come from: an address, a repo, or its marketplace's own folder. */
  source: string;
  /** The command its marketplace runs to install it: such a plugin is installed in a terminal, where the CLI asks. */
  command?: string;
  /** How many times it was installed, when the marketplace says. */
  installs?: number;
}

export interface PluginSearch {
  /** The best matches, 60 at most. */
  plugins: AvailablePlugin[];
  /** How many match in all. */
  total: number;
}

/** A change, one command of the CLI's (`remove` runs one per install named). */
export type PluginAction =
  | { do: "switch"; id: string; on: boolean; place: "everywhere" | "here" }
  | { do: "install"; id: string; place: "everywhere" | "here" }
  | { do: "update"; id: string; places: PluginPlace[] }
  | { do: "remove"; id: string; places: PluginPlace[]; keepData: boolean }
  | { do: "addMarketplace"; source: string }
  | { do: "updateMarketplace"; name: string }
  | { do: "removeMarketplace"; name: string };

/** Why a change failed, as far as the CLI's words tell. */
export type PluginFailure = "offline" | "notFound" | "access" | "tooOld" | "timeout" | "other";

export type PluginResult =
  | {
      status: "done";
      /** `update`: whether there was a newer version, and which. */
      updated?: boolean;
      version?: string;
      /** `install`: how many of its options are still to fill in. */
      unsetOptions?: number;
      /** `addMarketplace`: the name it took. */
      marketplace?: string;
    }
  /** `install`, `update`: it installs by running this command, which the person must see and accept in a terminal. */
  | { status: "needsTerminal"; command: string }
  | { status: "failed"; reason: PluginFailure; message: string };

/** Whose plugins, and seen from where. */
export interface Where {
  cli: PluginCli;
  /** The open project; null: none, only what holds for every project counts. */
  projectId: string | null;
  /** The active account's profile folder, for the CLI that has profiles; undefined: the default one. */
  configDir?: string;
}

/** What is installed and from which marketplaces. Rejects with kind `notFound` when the CLI is not installed, `toolsUnavailable` when it is too old to manage plugins. */
export const listPlugins = ({ cli, projectId, configDir }: Where) => call<PluginsList>("plugins_list", { cli, projectId, configDir: configDir ?? null });

/** The plugins on offer that match `query` (every one, the most installed first, when it is empty), of one marketplace or all. */
export const searchPlugins = ({ cli, projectId, configDir }: Where, query: string, marketplace: string | null) =>
  call<PluginSearch>("plugins_search", { cli, projectId, configDir: configDir ?? null, query, marketplace });

/** Runs one change. A refusal of the CLI's is an answer (`failed`), not a rejection. */
export const runPluginAction = ({ cli, projectId, configDir }: Where, action: PluginAction) =>
  call<PluginResult>("plugins_run", { cli, projectId, configDir: configDir ?? null, action });
