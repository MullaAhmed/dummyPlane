import { defineMessages, plural } from "@/i18n";
import type { Level } from "@/mission/router";
import type { FleetTypeErrorCode } from "./store";

/**
 * Fleet types' words (docs/design/fleets.md): Generic's name and line, and Settings › Fleets, its editor and its refusals.
 * Sub-agents and the plan read "role" and "fleet type" in the same words: a type is what a Fleet is set up as.
 */
export const fleetTypesMessages = defineMessages({
  /** Generic is today's Fleet: a fleet with no type. Its name is reserved, and shown wherever a fleet's type is. */
  generic: {
    name: "Generic",
    /** One line, in the picker and on Settings › Fleets' first row. */
    description: "Today's Fleet: it plans with you, then a Manager runs the team",
    builtIn: "Built in",
    /** Under Generic's line, where its editor would be. */
    readOnly: "It is built in: it has no playbook, roster or phases to edit. A Fleet started with no type runs as it",
  },
  /**
   * Where a fleet is made (docs/design/fleets.md, "Where you see it"): the ＋ menu's Fleet view, the group menu's Link a
   * fleet and the palette's lines. They offer a choice only when the repo has a fleet type: Generic comes first.
   */
  picker: {
    /** The ＋ menu's view and its list, a screen reader's name for the group of rows. */
    title: "Fleet type",
    /** The group menu's list of types, under its "Link a Fleet". */
    list: "Fleet types",
    /** A row's line when its type has no description: what it holds, as in Settings › Fleets. */
    summary: (roles: number, phases: number) => (roles === 0 && phases === 0 ? "No roles or phases yet" : `${plural(roles, "role", "roles")}, ${plural(phases, "phase", "phases")}`),
    /** The palette's lines for a type: the plain "Fleet" and "Link a Fleet" stay Generic's. */
    fleet: (name: string) => `Fleet: ${name}`,
    linkFleet: (name: string) => `Link a Fleet: ${name}`,
  },
  /** On a Fleet's header, beside its type (`useFleetType`): when its type was deleted, the fleet runs as Generic. */
  deletedType: "Its fleet type was deleted: it runs as Generic",
  /** The mark that stands for a deleted type on the header, in the wait tone; `deletedType` is its hint. */
  deletedMark: "Type deleted",
  /** The hint of a type's tag on the header: its name whole (the tag cuts a long one), then its description. */
  typeHint: (name: string, description: string) => `${name}: ${description}`,
  /** One line under the section's name: what a fleet type is. */
  what: "A fleet type sets a Fleet up in advance for one kind of work: a playbook, a roster of roles and the mission's defaults, for this repo",
  noProject: "Open a project to see its fleet types",
  reading: "Reading the fleet types…",
  readFailed: "Could not read the fleet types",
  readNext: "Try again. Nothing was changed",
  retry: "Try again",
  list: "Fleet types of this repo",
  newType: "New fleet type",
  /** The name a new type gets, made free ("New fleet type (2)") when it is taken. */
  newName: "New fleet type",
  fromTemplate: "New from template",
  /** The pane beside the list while the repo has no type of its own. */
  empty: "No fleet types in this repo yet. A Fleet with none is Generic",
  duplicate: "Duplicate",
  delete: "Delete",
  deleteTitle: (name: string) => `Delete the fleet type ${name}?`,
  deleteBody: "Its playbook, roster and phases are lost. The agent presets its roles use stay",
  deleteConfirm: "Delete",
  cancel: "Cancel",
  saveFailed: "Could not save the fleet type",
  saveNext: "Try again. What is on screen is what will be saved",
  /** A type's changes reach a mission when its Fleet is created or its plan proposed, never one under way. */
  appliesNext: "Changes apply to the Fleets you start from it next: a mission under way keeps what it was told",
  /** A list row's summary: what the type holds. */
  counts: {
    roles: (n: number) => plural(n, "role", "roles"),
    phases: (n: number) => plural(n, "phase", "phases"),
  },
  /** A list row's summary when the type holds neither a roster nor phases. */
  emptyType: "No roles or phases yet",
  tabs: { general: "General", playbook: "Playbook", roster: "Roster", phases: "Phases" },
  general: {
    identity: "Fleet type",
    name: "Name",
    nameHint: "Shown in the picker and on the Fleet's header",
    description: "Description",
    descriptionHint: "One line, in the picker",
    mission: "Missions",
    budgets: "Budgets",
    budgetsEnforced: "Enforced",
    budgetsTargets: "Targets only",
    budgetsEnforcedHint: "Told at 80 % and 100 %, red at twice the budget",
    budgetsTargetsHint: "Only targets, as in a night run: for work whose length is not known",
    planApproval: "Plan approval",
    planWhole: "The whole plan",
    planPhase: "One phase at a time",
    planWholeHint: "The whole plan is approved before anything starts, later changes are amendments",
    planPhaseHint: "You approve the first phase, and each later one at its gate, planned from what the one before found",
    maxActive: "Max active agents",
    maxActiveHint: "At most this many agents work at once. Empty: the mission's default",
    maxActivePlaceholder: "Default",
    reportsFolder: "Reports folder",
    reportsFolderHint: "Where agents commit their reports, from the repo's root. {mission} stands for the mission's name. Empty: none",
    reportsFolderPlaceholder: "docs/audits/{mission}",
    scratchFolder: "Scratch folder",
    scratchFolderHint: "Outside the repo, for what the roles build and nobody keeps. {tmp} is a folder of dummyPlane's in the system's temp folder, {mission} the mission's name. Empty: none",
    scratchFolderPlaceholder: "{tmp}/{mission}",
  },
  playbook: {
    label: "Playbook",
    hint: "Added to the Fleet's instructions and its Manager's: the phases, what each hands the next, what done means, what to ask you first. Write it in English. Saved when you leave the field",
    placeholder: "Start with a harness, then capture each story, then audit…",
  },
  roster: {
    hint: "The roles a plan may use. A role runs its agents on one of this repo's agent presets",
    list: "Roles of this type",
    none: "No roles yet. The Fleet plans with its own kit",
    add: "Add a role",
    newName: "New role",
    role: (name: string) => `Role ${name}`,
    name: "Name",
    nameHint: "A plan names the role by it",
    description: "What it does",
    preset: "Agent preset",
    presetNone: "The Fleet's own kit",
    presetDeleted: "Preset deleted",
    presetReading: "Reading the presets…",
    level: "Level",
    levelNone: "The plan's",
    maxAtOnce: "Max at once",
    maxAtOncePlaceholder: "No cap",
    isolation: "Worktree",
    isolationOwn: "Its own",
    isolationShared: "Shared in a phase",
    isolationOwnHint: "Each agent works in its own worktree and branch",
    isolationSharedHint: "The role's agents of a phase share one worktree: they write, dummyPlane commits",
    moveUp: (name: string) => `Move ${name} up`,
    moveDown: (name: string) => `Move ${name} down`,
    remove: (name: string) => `Remove ${name}`,
  },
  /** The router's internal levels, as the interface shows them. */
  levels: { faible: "Low", moyen: "Medium", eleve: "High", extreme: "Extreme" } satisfies Record<Level, string>,
  phases: {
    hint: "The flow of a mission, in order. A gate holds a phase for your answer",
    list: "Phases of this type",
    none: "No phases yet. The Fleet plans freely, with the roster",
    add: "Add a phase",
    newTitle: "New phase",
    phase: (title: string) => `Phase ${title}`,
    title: "Title",
    goal: "Goal",
    goalHint: "What happens in it, and what it hands the next",
    roles: "Roles",
    rolesNone: "Add roles to the roster to pick them here",
    gate: "Gate",
    gateHint: "The question you answer before it starts. Empty: no gate",
    gatePlaceholder: "Is this your app?",
    moveUp: (title: string) => `Move ${title} up`,
    moveDown: (title: string) => `Move ${title} down`,
    remove: (title: string) => `Remove ${title}`,
  },
  /** What adding a template did, when it made agent presets its roles use. */
  added: {
    withPresets: (name: string, presets: number) => `Added ${name} and ${plural(presets, "agent preset", "agent presets")}`,
  },
  /** Refusals of the store (`FleetTypeError`), said where they happen. */
  errors: {
    blankName: "A fleet type needs a name",
    reservedName: (name: string) => `${name} is the name of today's Fleet: pick another`,
    nameTaken: (name: string) => `Another fleet type is already named ${name}`,
    notFound: "This fleet type is gone: it was deleted meanwhile",
    notRead: "The fleet types could not be read: nothing was saved",
    blankRole: "A role needs a name",
    roleTooLong: (name: string) => `${name} is too long: a role's name has 40 characters at most`,
    roleTwice: (name: string) => `The roster already has a role named ${name}`,
    blankPhase: "A phase needs a title",
    phaseTwice: (title: string) => `The flow already has a phase titled ${title}`,
    unknownRole: (subject: string) => `A phase names a role the roster does not have (${subject})`,
    badCount: "A cap is a whole number of 1 or more, or empty for none",
    scratchRelative: "The scratch folder must be a full path, or start with {tmp}",
    scratchClimbs: "The scratch folder may not use .. to climb out",
    scratchInRepo: "The scratch folder lies inside the repo: its agents could commit it",
    presetTemplateMissing: (id: string) => `A role names an agent preset template this version does not have (${id})`,
  } satisfies Record<FleetTypeErrorCode, string | ((subject: string) => string)>,
});
