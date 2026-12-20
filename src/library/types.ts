import type { AgentPreset } from "@/agentPresets/types";
import type { FleetType } from "@/fleetTypes/types";

/*
 * The project's Library (docs/design/library.md): the plugins, skills, agent presets and fleet types its people share as
 * files of the project. Mirrors Rust's `library`. An item of it is only listed, shared and exported: no launch may take
 * one before the user can approve it, so never hand an item's `content` to an agent, a mission or a spawn.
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
