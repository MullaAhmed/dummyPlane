import { defineMessages, plural } from "@/i18n";
import { clip } from "@/agents/taskSummary";
import type { Level } from "@/mission/router";
import type { FleetTypeErrorCode } from "./store";

/**
 * Fleet types' words (docs/design/fleets.md): Generic's name and line, and Library › Fleet types, its editor and its refusals.
 * Sub-agents and the plan read "role" and "fleet type" in the same words: a type is what a Fleet is set up as.
 */
export const fleetTypesMessages = defineMessages({
  /** Generic is today's Fleet: a fleet with no type. Its name is reserved, and shown wherever a fleet's type is. */
  generic: {
    name: "Generic",
    /** One line, in the picker and on Library › Fleet types' first row. */
    description: "Plans with you; agents work in lanes, a Manager merges",
    builtIn: "Built in",
    /** Under Generic's line, where its editor would be. */
    readOnly: "Built in, nothing to edit; a Fleet with no type uses it",
    /** How a Generic Fleet runs, drawn as four steps where its editor would be. */
    flowLabel: "How it runs",
    flow: [
      { title: "It plans with you", body: "You give it a goal; it asks what it must know, then splits the goal into tasks, each with an owner" },
      { title: "You approve", body: "Nothing starts before you start the plan; later changes come back to you as amendments" },
      { title: "Each owner gets a lane", body: "One agent per lane keeps its own tasks; agents talk to each other and hand tasks to another lane" },
      { title: "The Manager merges", body: "It watches the board, merges finished work, unblocks agents and asks you when it must" },
    ],
    /** Under the steps: what a fleet type adds to it. */
    yours: "Your own types",
    typesAdd: "A fleet type sets this up in advance for one kind of work: its lanes, their presets, its phases and the gates where you are asked",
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
    /** A row's line when its type has no description: what it holds, as in Library › Fleet types. */
    summary: (roles: number, phases: number) => (roles === 0 && phases === 0 ? "No lanes or phases yet" : `${plural(roles, "lane", "lanes")}, ${plural(phases, "phase", "phases")}`),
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
  what: "Lanes of agents, their phases and gates, for one kind of mission, in this project",
  noProject: "Open a project to see its fleet types",
  noProjectTitle: "No project open",
  toProjects: "Go to projects",
  /** A template's page, and the way to them from a repo with no type. */
  gallery: { add: "Add to this project", tag: "Template", here: "In this project", browse: "Browse templates" },
  /** Its head: a Fleet of this type, on the last canvas shown. */
  start: "Start a Fleet",
  startLabel: (name: string) => `Start a Fleet: ${name}`,
  startOnLast: "Starts on your last canvas",
  noCanvas: "Open a canvas to start a Fleet",
  /** The parts of its page. */
  parts: { team: "Team", phases: "Phases", missions: "Missions", instructions: "Instructions" },
  noInstructions: "None",
  reading: "Reading the fleet types…",
  readFailed: "Could not read the fleet types",
  readNext: "Try again. Nothing was changed",
  retry: "Try again",
  list: "Fleet types of this project",
  newType: "New fleet type",
  /** The name a new type gets, made free ("New fleet type (2)") when it is taken. */
  newName: "New fleet type",
  fromTemplate: "New from template",
  /** The pane beside the list while the repo has no type of its own. */
  empty: "No fleet types in this project yet. A Fleet with none is Generic",
  duplicate: "Duplicate",
  delete: "Delete",
  deleteTitle: (name: string) => `Delete the fleet type ${name}?`,
  deleteBody: "Its playbook, roster and phases go with it. The agent presets its roles use stay",
  deleteConfirm: "Delete",
  deleted: (name: string) => `Fleet type ${clip(name, 30)} deleted`,
  undo: "Undo",
  cancel: "Cancel",
  saveFailed: "Could not save the fleet type",
  saveNext: "Try again: what you see will be saved",
  /** A type's changes reach a mission when its Fleet is created or its plan proposed, never one under way. */
  appliesNext: "Applies to the next Fleet; running missions keep theirs",
  /** A list row's summary: what the type holds. A role is a lane of the workflow. */
  counts: {
    roles: (n: number) => plural(n, "lane", "lanes"),
    phases: (n: number) => plural(n, "phase", "phases"),
  },
  /** A list row's summary when the type holds neither a roster nor phases. */
  emptyType: "No lanes or phases yet",
  /**
   * The Workflow tab: the type's roles as lanes (rows) across its phases (columns), the gates between them. A role is a
   * lane: its agents keep their own tasks and hand tasks to other lanes (docs/design/fleets.md, "Role lanes and hand-off").
   */
  workflow: {
    /** The tab's lead line, over the grid: how lanes behave once a mission runs. */
    lead: "Each lane is a role. Its agent keeps its own tasks, lanes hand tasks to each other, and the Manager merges and unblocks",
    grid: "Lanes across phases",
    lanes: "Lanes",
    /** The one column of a type with no phases. */
    wholeMission: "Whole mission",
    noPhases: "No phases: every lane works from the start. Add a phase to split the mission into steps, with a gate where you want to be asked",
    noLanes: "No lanes yet. Add the roles that work in this kind of mission; with none, the Fleet plans with its own setup",
    addLane: "Add a lane",
    addPhase: "Add a phase",
    /** A cell's toggle, for a screen reader and its tooltip. */
    cell: (lane: string, phase: string) => `${lane} works in ${phase}`,
    gate: (question: string) => `Gate: ${question}`,
    gateMark: "Gate",
    phaseNumber: (n: number) => `${n}`,
    /** A lane's facts, under its name. */
    presetNone: "Fleet's setup",
    width: (n: number) => (n === 1 ? "one at a time" : `up to ${n} at once`),
    shared: "shared worktree",
    editLane: (name: string) => `Edit the lane ${name}`,
    editPhase: (title: string) => `Edit the phase ${title}`,
    /** The panel beside the grid, for the lane or phase picked. */
    laneTitle: "Lane",
    phaseTitle: "Phase",
    close: "Close",
  },
  general: {
    name: "Name",
    description: "What it is for",
    descriptionPlaceholder: "What this Fleet is for, in one line",
    budgets: "Budgets",
    budgetsEnforced: "Enforced",
    budgetsTargets: "Targets only",
    budgetsEnforcedHint: "Told at 80 % and 100 %, red at twice the budget",
    budgetsTargetsHint: "Targets, not limits",
    planApproval: "Plan approval",
    planWhole: "The whole plan",
    planPhase: "One phase at a time",
    planWholeHint: "The whole plan is approved before anything starts, later changes are amendments",
    planPhaseHint: "Approve each phase at its gate",
    maxActive: "Max active agents",
    maxActiveHint: "At most this many agents work at once. Empty: the mission's default",
    maxActivePlaceholder: "Default",
    reportsFolder: "Reports folder",
    reportsFolderHint: "From the project's root; {mission}: the mission's name",
    reportsFolderPlaceholder: "docs/audits/{mission}",
    scratchFolder: "Scratch folder",
    scratchFolderHint: "Outside the project, not kept. {tmp}: temp folder; {mission}: mission name",
    scratchFolderPlaceholder: "{tmp}/{mission}",
  },
  playbook: {
    hint: "Its playbook, read by the Fleet and its Manager",
    placeholder: "Start with a harness, then capture each story, then audit…",
  },
  roster: {
    hint: "Roles a plan may use, each on one of this project's presets",
    list: "Roles of this type",
    none: "No roles yet. The Fleet plans with its own setup",
    add: "Add a role",
    newName: "New role",
    role: (name: string) => `Role ${name}`,
    name: "Name",
    /** The name field's placeholder, once, instead of a hint on every card: what the name is for. */
    namePlaceholder: "Name a plan uses",
    description: "What it does",
    preset: "Agent preset",
    presetNone: "The Fleet's own setup",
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
    isolationSharedHint: "A phase's agents of this role share a worktree, committed by dummyPlane",
    moveUp: (name: string) => `Move ${name} up`,
    moveDown: (name: string) => `Move ${name} down`,
    remove: (name: string) => `Remove ${name}`,
  },
  /** The router's internal levels, as the interface shows them. */
  levels: { faible: "Low", moyen: "Medium", eleve: "High", extreme: "Extreme" } satisfies Record<Level, string>,
  phases: {
    hint: "Missions run these in order; a gate waits for your answer",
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
    withPresets: (name: string, presets: number) => `Added ${clip(name, 24)} and ${plural(presets, "agent preset", "agent presets")}`,
  },
  /** Refusals of the store (`FleetTypeError`), said where they happen. */
  errors: {
    blankName: "A fleet type needs a name",
    reservedName: (name: string) => `${name} is the name of today's Fleet: pick another`,
    nameTaken: (name: string) => `Another fleet type is already named ${name}`,
    notFound: "This fleet type was deleted meanwhile",
    notRead: "The fleet types could not be read",
    blankRole: "A role needs a name",
    roleTooLong: (name: string) => `${name} is too long: a role's name has 40 characters at most`,
    roleTwice: (name: string) => `The roster already has a role named ${name}`,
    blankPhase: "A phase needs a title",
    phaseTwice: (title: string) => `The flow already has a phase titled ${title}`,
    unknownRole: (subject: string) => `A phase names a role the roster does not have (${subject})`,
    badCount: "A cap is a whole number of 1 or more, or empty for none",
    scratchRelative: "The scratch folder must be a full path, or start with {tmp}",
    scratchClimbs: "The scratch folder may not use .. to climb out",
    scratchInRepo: "The scratch folder lies inside the project: its agents could commit it",
    presetTemplateMissing: "A role needs a preset this version does not have",
  } satisfies Record<FleetTypeErrorCode, string | ((subject: string) => string)>,
});
