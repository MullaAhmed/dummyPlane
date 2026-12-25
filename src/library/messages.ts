import { defineMessages, plural } from "@/i18n";
import type { Held, HeldWhy, LibraryItem, LibraryKind, Need, NeedKind, Note, NoteWhat } from "./types";

/** The Library's words: what an item is, what it lacks, and why one is held or not shared. */
export const libraryMessages = defineMessages({
  title: "Library",
  what: "Plugins, skills, presets and fleet types kept in this project's files, for everyone who works on it",
  empty: "Nothing is shared in this project yet",
  kinds: { plugin: "Plugins", skill: "Skills", preset: "Presets", fleet: "Fleet types" } satisfies Record<LibraryKind, string>,
  kind: { plugin: "Plugin", skill: "Skill", preset: "Preset", fleet: "Fleet type" } satisfies Record<LibraryKind, string>,
  /** Over an item's page: how agents come to use it. A skill needs no word: its folder reaches them. */
  useIt: {
    preset: "Add it to yours, and agents can start from it",
    fleet: "Add it to yours, and a Fleet can start from it",
    plugin: "Install it in Settings, Plugins, to use it",
  },
  /** The same, while it is not approved. */
  useAfter: "Approve it first, then add it to yours",
  /** Where the user stands on an item, in a row and on its page. */
  approval: { approved: "You approved this version", waiting: "Not approved yet", changed: "Changed since you approved it" } satisfies Record<NonNullable<LibraryItem["approval"]>, string>,
  approvalTitle: "Your approval",
  approveHint: "Read it all: you approve exactly this version, with what it names",
  approvedItem: (name: string) => `${name} approved`,
  standing: { held: "Cannot be checked", incomplete: "Something is missing", complete: "Nothing is missing" },
  held: ({ why, subject }: Held): string => HELD[why](subject),
  /** What an item lacks, one line each. */
  missingItem: (key: string) => `The skill ${key} is not in this project`,
  missingValue: (server: string, name: string) => `The server ${server} needs a value for ${name}`,
  need: ({ kind, name, here }: Need): string =>
    here === null ? `Needs the ${NEED[kind]} ${name}` : here ? `The ${NEED[kind]} ${name} is on this PC` : `The ${NEED[kind]} ${name} is not on this PC`,
  notInstalled: "Not installed on this PC",
  otherVersion: (here: string, shared: string) => `Version ${here} is on this PC, ${shared} is shared`,
  /** What sharing or exporting says before it writes. */
  note: ({ what, place }: Note): string => NOTE[what](place),
  refusedTitle: "Nothing was written",
  leftOut: (count: number) => `${plural(count, "value is", "values are")} left out`,
  share: "Share in this project",
  shared: (name: string) => `${name} is shared in this project`,
  /** Sharing over a file that changed since the user saw it. */
  conflict: "This item changed in the project's files. Look at it again before you replace it.",
  unshare: "Take out of the Library",
  unshareChanged: "Not taken out: this item changed in the project's files. Look at it again first.",
  export: "Export…",
  exported: (count: number) => `${plural(count, "item", "items")} exported`,
  exportHint: "One file to send someone, who brings it in with Import",

  /* The screen (LibrarySection.tsx). */
  reading: "Reading the project's files…",
  readFailed: "Could not read the Library",
  readNext: "Check that the project's folder is still there",
  retry: "Try again",
  noProject: "No project open",
  noProjectHint: "Open a project to see what its people share",
  listLabel: "What this project shares",
  pick: "Pick an item to see what it holds",
  shareOwn: "Share one of yours",
  noneToShare: "None to share",
  skillsShare: "Skills are shared once their file is committed",
  differs: "Yours differs",
  readingPlugins: "Reading your plugins…",
  pluginsFailed: "Could not read your plugins",

  /* One item. */
  itemFile: "Its file does not read, so nothing of it can be shown",
  missingTitle: "Something is missing",
  whatRuns: "What it would run or read",
  parts: {
    item: "Its own file",
    library: "From the Library",
    skill: "Skills",
    command: "Commands",
    subagent: "Sub-agents",
    plugin: "Plugins",
    server: "MCP servers",
    program: "Programs",
    config: "Config files",
  },
  files: (count: number) => plural(count, "file", "files"),
  whatNames: "What it names",
  eachNeeds: "Each PC needs",
  needKinds: { skill: "Skill", subagent: "Sub-agent", plugin: "Plugin", mcpServer: "Server" },
  here: { here: "On this PC", missing: "Not on this PC", unknown: "Not known" },
  instructions: "Instructions",
  noInstructions: "No instructions",
  model: "Model",
  agent: "Agent",
  ownChoice: "The agent's own",
  roles: "Roles",
  noRoles: "No roles",
  rolePreset: (key: string) => `Preset ${key}`,
  skillText: "SKILL.md",
  pluginId: "Plugin",
  marketplace: "Marketplace",
  version: "Version",
  skillFolder: "Its folder is in Settings, Skills",
  openSkills: "Open Skills",
  openPlugins: "Open in Plugins",

  /* Taking one out. */
  takeOutTitle: (name: string) => `Take ${name} out of the Library?`,
  takeOutHint: (path: string) => `${path} is deleted. Once committed, it is gone for everyone`,
  takeOut: "Take out",
  cancel: "Cancel",
  takeOutFailed: "Could not take it out",

  /* Sharing one of the user's own. */
  shareTitle: (name: string) => `Share ${name}`,
  shareHint: "A file of the project that others read",
  replaces: "This replaces the shared copy",
  preparing: "Reading what would be written…",
  previewFailed: "Could not read what would be written",
  warnedTitle: "Check before you share",
  seeFile: "See the file",
  confirmShare: "Share",
  shareFailed: "Could not share it",
  committed: "Others get it once its file is committed",
  lookAgain: "Look again",

  /* Adding one to the user's own. */
  addToMine: "Add to mine",
  addTitle: (name: string) => `Add ${name} to yours`,
  addHint: "All it lets an agent do. Nothing is saved yet.",
  addRenamed: (shared: string, name: string) => `You have another ${shared}, so this one is called ${name}`,
  addPreset: (name: string) => `Its preset ${name}`,
  addHasPreset: "You have it already",
  /** A fleet type whose roles name no preset. */
  addNoPreset: "Its roles name no preset, so its agents start as you set them up",
  addedBefore: (name: string) => `You have ${name} already`,
  addedBeforeHint: "One of yours is this very preset, so nothing is added",
  openMine: "Open mine",
  added: (name: string) => `${name} is one of yours now`,
  fillIn: (names: readonly string[]) => `Its author left out ${names.join(", ")}. Fill it in before you use it.`,
  addStale: "Something changed in the project's files. Look at it again before you add it.",
  addFailed: "Could not add it to yours",
  gives: {
    permission: "Permissions",
    ownPermission: "Your own settings decide",
    chrome: "Your browser",
    chromeHint: "It works in your own Chrome, with your sign-ins",
    carried: "Programs it starts",
    servers: "MCP servers",
    plugins: "Plugins",
    skills: "Skills",
    subagents: "Sub-agents",
    ownModel: "Your own default",
    youFill: (name: string) => `${name}: left out, for you to fill in`,
  },

  /* Importing. */
  import: "Import…",
  importYes: "Import",
  importTitle: "Import into the Library",
  importWaits: "Nothing of it is used until you approve it",
  importEmpty: "This file holds nothing to bring in",
  importSame: "Here already, the very same",
  importOther: "Another of this name is here, and stays",
  imported: (count: number) => `${plural(count, "item", "items")} brought in`,
  importLeft: (count: number) => `${plural(count, "item", "items")} not brought in`,
  importKept: (name: string) => `${name}: another of this name is here by now`,
  importReadFailed: "Could not read this file as an export",
  importFailed: "Could not bring it in",

  /* Exporting. */
  exportTitle: "Export from the Library",
  exportShared: "Shared in this project",
  exportYours: "Yours",
  exportPick: "Tick what goes in the file",
  goesAlong: "Goes along with them",
  exportSize: (size: string) => `About ${size}`,
  exportFailed: "Could not export",
  exportPreviewFailed: "Could not read what would be exported",
});

const HELD: Record<HeldWhy, (subject: string) => string> = {
  link: (subject) => `${subject} is a link, or leads out of the project`,
  nestedGit: (subject) => `${subject} holds a git repository of its own`,
  tooBig: (subject) => `${subject} is too big to check`,
  unreadable: (subject) => `${subject} cannot be read`,
  format: (subject) => `Its file is not valid: ${subject}`,
  newer: () => "It was made with a newer dummyPlane. Update dummyPlane to use it.",
  missingItem: (subject) => `It needs the preset ${subject}, which is not in the Library`,
  folder: (subject) => `It would open the folder ${subject} of this PC to its agents`,
};

const NEED: Record<NeedKind, string> = { skill: "skill", subagent: "subagent", plugin: "plugin", mcpServer: "server" };

/** A field of a file, as the interface names it. */
const FIELD: Record<string, string> = {
  key: "Its name needs at least one letter or digit",
  marketplace: "Its marketplace is on this PC only, so others could not install it",
  release: "Its version is not known",
};

const NOTE: Record<NoteWhat, (place: string) => string> = {
  value: (place) => `Left out, for each person to fill in: ${place}`,
  secret: (place) => `It looks like it holds a key or a password: ${place}`,
  secretFile: (place) => `This file usually holds secrets: ${place}`,
  folder: () => "Its scratch folder is on this PC only. Use a folder under {tmp}.",
  presetNotShared: (place) => `Share this role's preset first: ${place}`,
  format: (place) => FIELD[place] ?? `This cannot be shared as it is: ${place}`,
  unread: (place) => `It is missing, or cannot be checked: ${place}`,
  localPath: (place) => `It names a folder of this PC: ${place}`,
  outside: (place) => `Each person needs their own: ${place}`,
};
