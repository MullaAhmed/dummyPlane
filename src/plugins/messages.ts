import { clip } from "@/agents/taskSummary";
import { defineMessages, plural } from "@/i18n";
import type { BringsKind, PluginFailure } from "./ipc";

/**
 * Library › Plugins (docs/design/plugins.md). `cli` is always the CLI's own label, passed in. A scope is never named as
 * the CLIs do: "Every project" (user), "This project" (local), "the project's shared settings" (project).
 */
export const pluginsMessages = defineMessages({
  /** The list on the left. */
  listLabel: "Plugins",
  account: (name: string) => `Account: ${name}`,
  add: "Add a plugin",
  groups: {
    on: "On here",
    off: "Off here",
    /** No project open: what holds for every project. */
    onEverywhere: "On",
    offEverywhere: "Off",
    elsewhere: "In other projects",
    builtIn: "Built in",
  },
  /** One plugin, several tools: what differs between them, and what is done in one alone. */
  advanced: "Advanced",
  onIn: (cli: string) => `On in ${cli}`,
  offIn: (cli: string) => `Off in ${cli}`,
  /** Under the switch, of a tool that did not follow it. */
  keeps: (cli: string, on: boolean) => `Still ${on ? "on" : "off"} in ${cli}, which has no command to switch it`,
  notInstalled: "Not installed",
  installIn: (cli: string) => `Install in ${cli}`,
  removeFrom: (cli: string) => `Remove from ${cli}`,
  /** Under Install: the tools it goes to. */
  installsIn: (clis: string) => `Installs in ${clis}`,
  onlyEverywhere: (cli: string) => `Not in ${cli}, which only installs for every project`,
  /** A change that failed in one tool of several. */
  inTool: (what: string, cli: string) => `${what} in ${cli}`,
  onOff: "On or off",
  marketplaces: "Marketplaces",
  /** Where an MCP server with no plugin round it is added: two links in one line. */
  mcpServer: { lead: "An MCP server for one kind of agent goes in", presets: "Presets", share: "to share one, use", library: "Shared" },
  reading: "Reading the plugins…",
  /** After a few seconds: a CLI that fetches its marketplaces first. */
  readingLong: (cli: string) => `Still reading: ${cli} may be fetching its marketplaces, which can take a few minutes`,
  listFailed: "Could not read the plugins",
  listNext: (cli: string) => `Check that ${cli} starts in a terminal, then try again`,
  tooOld: (cli: string) => `This ${cli} is too old to manage plugins`,
  tooOldNext: "Update it, then try again",
  retry: "Try again",
  noCliTitle: "No agent with plugins",
  noCli: (clis: string) => `Plugins come with ${clis}: install one to manage its plugins here`,
  emptyTitle: "No plugins yet",
  empty: "A plugin packs skills, sub-agents, MCP servers and hooks that an agent loads together",

  /** What a plugin brings, counted: "12 skills". */
  count: (kind: BringsKind, n: number): string => {
    switch (kind) {
      case "skills":
        return plural(n, "skill", "skills");
      case "commands":
        return plural(n, "command", "commands");
      case "agents":
        return plural(n, "sub-agent", "sub-agents");
      case "servers":
        return plural(n, "MCP server", "MCP servers");
      case "hooks":
        return plural(n, "hook", "hooks");
      case "languageServers":
        return plural(n, "language server", "language servers");
      case "outputStyles":
        return plural(n, "output style", "output styles");
    }
  },
  kinds: {
    skills: "Skills",
    commands: "Commands",
    agents: "Sub-agents",
    servers: "MCP servers",
    hooks: "Hooks",
    languageServers: "Language servers",
    outputStyles: "Output styles",
  },

  /** A plugin's page. */
  update: "Update",
  updating: "Updating…",
  remove: "Remove",
  removing: "Removing…",
  thisProject: "This project",
  /** Neither CLI can take a project's own setting back. */
  choiceStays: "Once set here, the choice stays for this project",
  everyProject: "Every project",
  decidedBy: {
    everywhere: "Same as every project",
    here: "Set for this project, only for you",
    shared: "Set by the project's shared settings, for everyone on it",
  },
  nothingDecides: "Nothing turns it on here",
  everyProjectHint: "Where a project says nothing else",
  comesWith: (cli: string) => `Comes with ${cli}`,
  /** A CLI with no command to turn a plugin on or off. */
  stateOnly: (on: boolean) => (on ? "On" : "Off"),
  stateOnlyHint: (cli: string, file: string) => `${cli} has no command to switch it: change it in ${file}`,
  noDescription: "No description",
  brings: "What it brings",
  bringsNothing: "Nothing dummyPlane can list",
  more: (n: number) => `${n} more`,
  from: "Where it comes from",
  marketplace: "Marketplace",
  source: "Source",
  version: "Version",
  /** The command its marketplace declares to install it. */
  runs: "Installs by running",
  installedFor: "Installed for",
  places: { everywhere: "Every project", here: "This project", shared: "This project, with its shared settings" },
  otherProjects: "Also in",
  updated: "Updated",
  saved: "Saved data",
  options: "Options",
  optionsHint: "To see or fill in its options, type this in a conversation",
  copy: "Copy",
  copied: "Copied",
  openSource: (name: string) => `Open ${name} on the web`,

  /** One that only other projects have. */
  elsewhere: (projects: string) => `Installed for ${projects}, not for this one`,
  elsewhereNoProject: (projects: string) => `Installed for ${projects} only`,

  /** Installing: the page names the plugin, its marketplace and its source over the button. */
  install: "Install",
  installing: "Installing…",
  installFor: "Install for",
  installPlaces: { everywhere: "Every project", here: "This project only" },
  runsCode: "It runs its own code on this PC: install one you trust",
  installs: (n: string) => `${n} installs`,

  /** Finding one. */
  allMarketplaces: "All marketplaces",
  searching: "Reading the marketplaces…",
  searchFailed: "Could not read the marketplaces",
  shown: (shown: number, total: string) => `${shown} of ${total}, the most installed first`,
  matches: (shown: number, total: number) => (total > shown ? `${shown} of ${total} matches` : plural(total, "match", "matches")),
  noMatch: (query: string) => `Nothing matches “${query}”`,
  noMatchNext: "Try fewer words, or add the marketplace it is in",
  noMarketplace: "Plugins come from a marketplace: add one to see what it offers",
  toMarketplaces: "Add a marketplace",

  /** The marketplaces. */
  marketplacesHint: "Its plugins run code on this PC: add one you trust",
  sourceLabel: "Add a marketplace",
  sourcePlaceholder: "owner/repo, an https address or a folder",
  addSource: "Add",
  adding: "Adding…",
  fromIt: (n: number) => (n === 0 ? "None installed" : `${n} installed`),
  builtInMarketplace: (cli: string) => `Comes with ${cli}`,
  updateMarketplace: (name: string) => `Update ${name}`,
  removeMarketplace: (name: string) => `Remove ${name}`,
  removeMarketplaceTitle: (name: string) => `Remove the marketplace ${name}?`,
  removeMarketplaceAlone: "No plugin was installed from it. You can add it again at any time",
  removeMarketplaceWith: (plugins: string, n: number) =>
    `${plural(n, "plugin", "plugins")} from it ${n === 1 ? "goes" : "go"} too, in every project, with ${n === 1 ? "its" : "their"} options and saved data: ${plugins}`,
  noMarketplacesYet: "None yet",

  /** Removing a plugin. */
  removeTitle: (name: string) => `Remove ${name}?`,
  removeTitleFrom: (name: string, clis: string) => `Remove ${name} from ${clis}?`,
  /** Said of one tool of several. */
  ofTool: (cli: string, line: string) => `${cli}: ${line}`,
  removeEverywhere: "It goes from every project, with all it brings",
  removeHere: "It goes from this project, with all it brings",
  removeShared: "It also goes from the project's shared settings, for everyone on it",
  keepData: (size: string) => `Keep its saved data (${size})`,
  removeOptions: "Its options and secrets go too",
  cancel: "Cancel",

  /** What a change did. */
  done: {
    installed: (name: string) => `${clip(name, 36)} installed`,
    unset: (n: number) => `${plural(n, "option", "options")} to fill in on its page`,
    updated: (name: string, version: string | undefined) => (version ? `${clip(name, 30)} updated to ${version}` : `${clip(name, 36)} updated`),
    upToDate: (name: string) => `${clip(name, 30)} is already up to date`,
    removed: (name: string) => `${clip(name, 36)} removed`,
    marketplaceAdded: (name: string) => `Marketplace ${clip(name, 30)} added`,
    marketplaceUpdated: (name: string) => `Marketplace ${clip(name, 30)} updated`,
    marketplaceRemoved: (name: string) => `Marketplace ${clip(name, 30)} removed`,
  },
  failed: {
    on: (name: string) => `Could not turn ${name} on`,
    off: (name: string) => `Could not turn ${name} off`,
    install: (name: string) => `Could not install ${name}`,
    update: (name: string) => `Could not update ${name}`,
    remove: (name: string) => `Could not remove ${name}`,
    addMarketplace: "Could not add this marketplace",
    updateMarketplace: (name: string) => `Could not update ${name}`,
    removeMarketplace: (name: string) => `Could not remove ${name}`,
  },
  /** What to do next, by why it failed; "other" leaves the CLI's own line to say it. */
  failedNext: {
    offline: "Check your connection, then try again",
    notFound: "Check the name or address, or update its marketplace",
    access: "Its repository needs a sign-in: check git can read it",
    tooOld: "This version of the agent cannot do it: update it",
    timeout: "Stopped after five minutes: try again",
    other: undefined,
  } satisfies Record<PluginFailure, string | undefined>,
  /** A plugin installed by a command its marketplace declares: shown, and run in a terminal where the CLI asks. */
  needsTerminal: (name: string) => `${name} installs by running a command`,
  /** The same in a toast, away from its page, where the command is read and started. */
  goAhead: (name: string) => `${clip(name, 24)} needs your go-ahead`,
  goAheadNext: "It installs by running a command",
  showPage: "Show",
  needsTerminalNext: (cli: string) => `Read it first. ${cli} asks before it runs it`,
  toTerminal: "Go on in a terminal",

  /** Running agents still on the plugins they started with. */
  stale: (n: number) => `${plural(n, "running agent keeps", "running agents keep")} the plugins ${n === 1 ? "it" : "they"} started with`,
  staleAtWork: (n: number) => `${n} at work`,
  restartIdle: (n: number) => (n === 1 ? "Restart it" : `Restart ${n} agents`),
  restartHint: "Their conversations go on; one at work is left alone",
});
