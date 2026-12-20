import type { AgentPreset } from "@/agentPresets/types";
import type { FleetType } from "@/fleetTypes/types";

/*
 * The project's Library (docs/design/library.md): the plugins, skills, agent presets and fleet types its people share as
 * files of the project, and the project's own setup, which the agents' programs load by themselves. Mirrors Rust's
 * `library`. Nothing here may be handed to an agent, a mission or a spawn: no start takes an item yet.
 */

export const LIBRARY_KINDS = ["plugin", "skill", "preset", "fleet"] as const;
export type LibraryKind = (typeof LIBRARY_KINDS)[number];

/** One item, as a call names it: its kind, and its file's or folder's name. */
export interface ItemRef {
  kind: LibraryKind;
  key: string;
}

/**
 * Why an item cannot be checked. `missingItem`: a fleet type names a preset that is not in the Library. `folder`: its
 * scratch folder is outside `{tmp}`. `format`: its file does not hold what its kind holds (`subject` says what).
 */
export type HeldWhy = "link" | "nestedGit" | "tooBig" | "unreadable" | "format" | "newer" | "missingItem" | "folder";

export interface Held {
  why: HeldWhy;
  /** What it is about: a path of the project, a field, an item's key. */
  subject: string;
}

/** One thing an item would run or read. `library`: another item it names. */
export type PartWhat = "item" | "library" | "skill" | "command" | "subagent" | "plugin" | "server" | "program" | "config";

export interface Part {
  what: PartWhat;
  name: string;
  /** In the project; null for what is not a file of it (an installed plugin). */
  path: string | null;
  digest: string;
  /** A folder's files, from it. */
  files: string[];
}

export type NeedKind = "skill" | "subagent" | "plugin" | "mcpServer";

/** Something a preset names that is not in the project: each PC must have it. */
export interface Need {
  kind: NeedKind;
  name: string;
  /** Whether this PC has it; null: not known (a preset for another CLI than Claude Code). */
  here: boolean | null;
}

/** What a plugin's item holds. */
export interface SharedPlugin {
  /** `name@marketplace`. */
  plugin: string;
  /** `owner/repo` or an address. */
  marketplace: string;
  /** The version its author has. */
  release: string;
  description: string;
}

interface ItemBase extends ItemRef {
  /** `shared:<kind>:<key>`. */
  id: string;
  name: string;
  description: string;
  /** Its file or folder in the project. */
  path: string;
  /** Changes with any byte of `parts`; null while it is held. */
  fingerprint: string | null;
  parts: Part[];
  /** Every item it names, those its own items name included. */
  with: { kind: LibraryKind; key: string; name: string }[];
  /** The Library's skills it names that the project does not have. */
  missingItems: ItemRef[];
  /** Values its author left out of a server, such as a key: names only. */
  missingValues: { server: string; name: string }[];
  needs: Need[];
  held: Held | null;
  /** Its file as it was read: pass it back to replace or take out that very file. Null for a skill. */
  fileDigest: string | null;
  /** A plugin's version on this PC; null when it is not installed. */
  installed: string | null;
  /** Whether the user approved it as it stands, all it names included. `changed`: in another version. Null while it is held. */
  approval: "approved" | "waiting" | "changed" | null;
}

/** An item as the Library lists it. `content`: to show only; null while its file does not read. A skill's is its SKILL.md. */
export type LibraryItem =
  | (ItemBase & { kind: "plugin"; content: SharedPlugin | null })
  | (ItemBase & { kind: "skill"; content: string | null })
  | (ItemBase & { kind: "preset"; content: AgentPreset | null })
  | (ItemBase & { kind: "fleet"; content: FleetType | null });

/** One of the user's own, to share or export (`./own.ts` makes them). */
export interface Own extends ItemRef {
  content: unknown;
  /** For a fleet type: the key each of its presets is shared under, by the preset's id. */
  presets?: Record<string, string>;
}

/**
 * What is said about one place of an item. Left out: `value`. Refused: `secret`, `secretFile`, `folder`,
 * `presetNotShared`, `format`, `unread`. Warned: `localPath`. Needed on each PC: `outside`.
 */
export type NoteWhat = "value" | "secret" | "secretFile" | "folder" | "presetNotShared" | "format" | "unread" | "localPath" | "outside";

export interface Note {
  what: NoteWhat;
  item: ItemRef;
  /** "instructions", "server github, argument 3", a file. Never the secret itself. */
  place: string;
}

export interface Notes {
  leftOut: Note[];
  /** Anything here: nothing is written. */
  refused: Note[];
  warned: Note[];
  needs: Note[];
}

export interface SharePreview {
  /** The file's text; null when it cannot be made. */
  text: string | null;
  notes: Notes;
}

/** `conflict`: nothing was written, the file there is not the one the caller read; `item` is what is there. */
export type ShareOutcome = { status: "saved"; item: LibraryItem | null; notes: Notes } | { status: "conflict"; item: LibraryItem | null } | { status: "refused"; notes: Notes };

export interface Chosen {
  shared: ItemRef[];
  own: Own[];
}

export interface ExportPreview {
  /** All it would hold: the chosen items, and the Library's that they name. */
  items: ItemRef[];
  notes: Notes;
  /** In bytes; null when something is refused. */
  size: number | null;
}

/** What the project has under an item's key: nothing, the very same item, or another one, which is never replaced. */
export type There = "nothing" | "same" | "other";

/** An item of an export, as it is shown before it is brought in. */
export interface Arriving extends ItemRef {
  name: string;
  description: string;
  /** Its files, from its folder. */
  files: string[];
  /** Why it cannot be taken. */
  held: Held | null;
  there: There;
}

export interface ImportLook {
  /** Of the file's bytes: only what was shown is brought in. */
  digest: string;
  items: Arriving[];
}

/** What became of the chosen items. `kept`: something is there under its key already, left as it was. */
export interface Brought {
  written: ItemRef[];
  kept: ItemRef[];
  failed: { item: ItemRef; why: string }[];
}

/** One preset of a copy (`Copied`), in the version the user approved. */
export interface CopiedPreset {
  key: string;
  content: AgentPreset;
  /** Values its author left out of a server: empty in `content`, for the user to fill in. */
  missingValues: { server: string; name: string }[];
}

/** What the Library gives to copy among the user's own: a preset, or a fleet type with the presets its roles name. */
export interface Copied {
  presets: CopiedPreset[];
  fleet: FleetType | null;
}

/** A program whose setup is looked at; the others start as they are. */
export type SetupProgram = "claude" | "codex" | "gemini" | "grok";

/** Where a start is: its folder (none: the project's), and its program (none: any). */
export interface SetupPlace {
  folder?: string;
  program?: SetupProgram;
}

/**
 * What a thing of the setup is. The first ten run programs or give rights. `schedule`: a prompt Claude Code starts by itself
 * at set times (`name`: when, or its file; `shown`: the prompt). `mode`: the agents would ask less, or no
 * longer (`name` says which mode). `code`: an add-on of the project that may bring code to the agents' program. `file`: one that does not read as what it is, or whose use is not known.
 */
export type SetupWhat =
  | "code"
  | "hook"
  | "schedule"
  | "server"
  | "plugin"
  | "mode"
  | "permission"
  | "variable"
  | "setting"
  | "rule"
  | "file"
  | "skill"
  | "command"
  | "subagent"
  | "outputStyle"
  | "workflow";

/** One thing that waits for the user: a hook with the script it names, a server, a skill with all its files. */
export interface SetupWaits {
  id: string;
  what: SetupWhat;
  name: string;
  /** Runs programs or gives rights; some texts do too (a skill that allows itself tools). */
  runs: boolean;
  /** The programs a start in this folder loads it in. */
  programs: SetupProgram[];
  path: string;
  /** What it runs or allows, in full; what looks secret reads "(hidden)". Null for a text. */
  shown: string | null;
  /** Null while it is held. */
  fingerprint: string | null;
  /** Why it cannot be compared: it can be neither approved nor asked about until that is over. */
  held: Held | null;
  change: "new" | "changed";
  /** The user started without this very version: not asked about again. */
  declined: boolean;
  /** Its files that are not approved. */
  files: { path: string; change: "new" | "changed" }[];
  /** Of those, how many cannot be shown: too long, no text, or one that may hold a secret. It can be approved all the same. */
  unshown?: number;
}

/** What waits in one folder of the project. */
export interface SetupWaiting {
  /** What runs programs or gives rights first. */
  waits: SetupWaits[];
  /** Whether a start of the program asked about asks the user: something of its setup waits, can be approved, and was not declined. */
  ask: boolean;
  /** The app could not read its own approvals: only what was approved since it started counts. Say so, it is the app's fault. */
  fault: boolean;
  /** Whether the skills of subfolders were looked for; false outside a repository, or when git did not answer. */
  subfolders: boolean;
  /** They were not, as git gave no answer: there may be some nobody was asked about. False outside a repository. */
  unanswered?: boolean;
}

/** One file or setting of a thing that waits, as it was approved and as it is. */
export interface SetupText {
  path: string;
  /** Null when it is new, or was not kept. */
  before: string | null;
  /** Null when it is too long to show, no text, or may hold a secret. */
  now: string | null;
}

/** Where some files came from. */
export interface SetupOrigin {
  /** The newest commit that touched any of them; null when none is committed. */
  commit: { hash: string; subject: string; author: string } | null;
  /** How many are not as the last commit has them. */
  uncommitted: number;
}

/** What the user may decide on, as they were shown it: a thing of the setup, or an item of the Library. */
export type Approvable = Pick<SetupWaits, "id" | "fingerprint">;

/** A folder of the project in which something waits: its own, a worktree, or where an agent runs. */
export interface FolderWaits {
  /** What `setupWaiting`, `approve` and `startWithout` take as `folder`. */
  folder: string;
  /** The project's own folder. */
  own: boolean;
  /** How many things wait there. */
  waits: number;
  /** Of those, the ones the user started without. */
  declined: number;
  /** Who runs there: each agent's node and name. */
  agents: { node: string; name: string }[];
}

/**
 * `done`: `saved` is false when the app could not write it, so that it counts only until the app closes. `changed`:
 * nothing was done, something is no longer what the user was shown: show `now` and ask again.
 */
export type Decided = { status: "done"; saved: boolean; now: SetupWaiting } | { status: "changed"; now: SetupWaiting };
