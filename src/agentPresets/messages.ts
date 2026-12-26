import { defineMessages, plural } from "@/i18n";
import { clip } from "@/agents/taskSummary";
import type { PresetErrorCode } from "./store";
import type { PresetMissingReason } from "./types";

/**
 * Agent presets' words (docs/design/agent-presets.md): the Settings page's section, its templates, the right rail's
 * pop-up and what a preset's launch goes without. "Agent presets" in the interface; the team presets of `@/presets`
 * keep their name.
 */
export const agentPresetsMessages = defineMessages({
  /** One line under the section's name, and the rail pop-up's empty state: what a preset is. */
  what: "Model, skills, plugins, MCP servers and instructions for one kind of agent",
  noProject: "Open a project to see its agent presets",
  /** With no project open: what is missing, over that line, and the way to the projects. */
  noProjectTitle: "No project open",
  toProjects: "Go to projects",
  /** The headings of the section's list: what agents proposed (only while there is any), then the repo's presets. */
  listGroups: { proposals: "Proposals", presets: "Presets" },
  /** A proposal's row in the list, under the preset's name: who proposed what. */
  proposedCreate: (agent: string) => `New preset, proposed by ${agent}`,
  proposedUpdate: (agent: string) => `Changes proposed by ${agent}`,
  /** The way to the templates from a repo with no preset. */
  gallery: { here: "In this project", browse: "Browse templates" },
  /** Under "No presets in this repo yet": what one is. */
  emptyLine: "A preset sets up one kind of agent in advance: its model, the skills, plugins and MCP servers it loads, and its instructions",
  /** The empty state's first way: the New preset dialog on its blank preset. */
  emptyBlank: "New blank preset",
  /** The section's and the pop-up's button: it opens the New preset dialog (blank, or a template). */
  newPresetOpen: "New preset…",
  /**
   * The New preset dialog (`NewPresetDialog`): a blank preset or a template on its left, what it sets up on its right,
   * read before anything is added.
   */
  create: {
    title: "New preset",
    description: "Start blank, or from a template you can change after",
    search: "Search templates",
    noMatch: (query: string) => `No template matches “${query}”`,
    choices: "Blank or a template",
    blank: "Blank preset",
    blankShort: "nothing loads but what you pick",
    blankBody: "Nothing loads but what you pick. Name it, then choose its model, what it loads and its instructions.",
    /** The blank preset's kit, where a template names its own. */
    blankKit: "Empty until you pick",
    createBlank: "Create blank preset",
    add: "Add to this project",
    /** A template whose name the repo already has: it is added under a free name. */
    hereNext: (name: string) => `Already in this project: it is added as ${name}`,
    instructions: "Instructions",
    clearSearch: "Clear the search",
    /** What is chosen, read before it is added: the pane's name to a screen reader. */
    preview: "What it sets up",
    noKit: "No skills, plugins or MCP servers: its instructions do the work",
  },
  reading: "Reading the presets…",
  readFailed: "Could not read the presets",
  readNext: "Try again. Nothing was changed",
  retry: "Try again",
  list: "Presets of this project",
  /** The name a new preset gets, made free ("New preset (2)") when it is taken. */
  newName: "New preset",
  empty: "No presets in this project yet",
  pickOne: "Pick a preset to edit it",
  // The marks, as words beside a name (docs/design-system.md, Marks): never a dot.
  defaultMark: "Default",
  subagentMark: "Sub-agents",
  defaultMarkHint: "New agents in this project start from it",
  subagentMarkHint: "Sub-agents opened with no preset start from it",
  duplicate: "Duplicate",
  delete: "Delete",
  deleteTitle: (name: string) => `Delete the preset ${name}?`,
  deleteBody: "Running agents keep going and start without it next time",
  deleteDefault: (name: string) =>
    `Running agents keep going and start without it next time. New ones no longer start from ${name}`,
  deleteConfirm: "Delete",
  deleted: (name: string) => `Preset ${clip(name, 30)} deleted`,
  undo: "Undo",
  cancel: "Cancel",
  saveFailed: "Could not save the preset",
  saveNext: "Try again: what you see will be saved",
  /** A preset's changes reach the terminals started from it at their next launch, never a running one. */
  /** The editor's resting foot: when a change takes effect. Alone, "offered a restart" had no subject (COPY-02). */
  appliesNext: "Changes save as you go; running agents are offered a restart",
  /** The same foot for a few seconds after a save, until the next edit. */
  appliesSaved: "Saved. Running agents offer a restart",
  /** How many of a kind a preset names: a list row's summary, a template's contents. */
  counts: {
    skills: (n: number) => plural(n, "skill", "skills"),
    plugins: (n: number) => plural(n, "plugin", "plugins"),
    mcpServers: (n: number) => plural(n, "MCP server", "MCP servers"),
    subagents: (n: number) => plural(n, "sub-agent", "sub-agents"),
  },
  /** The kit's four kinds, each a part of the preset's page. */
  kinds: { skills: "Skills", plugins: "Plugins", mcp: "MCP servers", agents: "Sub-agents" },
  /** The preset page's head: its name, what it is for, and what it can do. */
  head: {
    description: "What it is for",
    descriptionPlaceholder: "What this agent is for, and when to start one",
    /** Under the empty field when its instructions' first line stands in for it, the line the lists show. */
    descriptionDerived: "From the first line of its instructions, until you write one",
    start: "Start an agent",
    startLabel: (name: string) => `Start an agent from ${name}`,
  },
  /**
   * The kit: what a terminal started from the preset loads, each kind showing only what is on, and its Edit opening the
   * whole list in place.
   */
  kit: {
    title: "What it loads",
    hint: "Only these load; anything installed later stays off",
    edit: "Edit",
    add: "Add",
    done: "Done",
    managePlugins: "Manage plugins",
    editLabel: (kind: string) => `Edit ${kind}`,
    addLabel: (kind: string) => `Add ${kind}`,
    none: {
      skills: "None: it loads no skills of yours",
      plugins: "None: it loads no plugins",
      mcp: "None: only dummyPlane's own tools",
      agents: "None: it can start no sub-agents of yours",
    },
    /** Beside the count: what its plugins bring of this kind, on without being named. */
    withPlugins: (n: number) => `+${n} with its plugins`,
    /** On such a chip, in its hover: why it is on. */
    follows: (plugin: string) => `Comes with ${plugin}`,
    /** Over the rows of what it names that this folder lacks. */
    missing: "Missing here",
    /** A kind's list while the folder's lists are read: the names show, the rest follows. */
    reading: "Reading what this folder has…",
  },
  general: {
    name: "Name",
    nameHint: "Sub-agents can ask for it by this name",
    advanced: "Advanced",
    agent: "Runs on",
    // Under the agent: a preset runs on one CLI, and the model and effort are that CLI's.
    agentHint: "Changing it clears the model and effort",
    launch: "Start",
    model: "Model",
    // No model: the router picks it from a sub-agent's level, else the terminal's own model or the agent's settings.
    routerDecides: "Picked for each task",
    modelHint: "The model router picks it; when that is off, the agent's own",
    effort: "Effort",
    effortOwn: "The agent's own",
    // A CLI the router does not route, or whose model is not named: its own, said with its name.
    cliOwnModel: (cli: string) => `${cli}'s own model`,
    modelName: "A model name",
    modelInvalid: "Not a name its CLI takes: letters and digits, with - . _ [ ] inside (64 at most)",
    modelsLoading: "Reading its models…",
    effortNoLevels: "This model takes no choice of effort",
    effortNeedsModel: "Choose a model: each one takes its own levels",
    // Under the effort of a CLI that lists Ultra for a model, where its own sub-agents are off.
    ultraOff: "No Ultra here: its own sub-agents are off",
    permission: "Permissions",
    permissionOwn: "The agent's settings",
    /** Under "Edit and run": a chat has no mode of that name, so it says which it gets (`@/engine/launchChat`). */
    permissionChat: "A chat started from it runs in Auto",
  },
  /** The editor's last line: what a preset of this CLI cannot hold, folded (the Edit panel's "Not on <CLI>"). */
  notOn: {
    title: (cli: string) => `Not on ${cli}`,
    notYet: (cli: string) => `Not yet on ${cli}`,
    // Subagents and carried servers are files of one CLI's own: its `.claude` folder and its `--mcp-config`.
    ownTo: (cli: string) => `${cli} has none of its own`,
    parts: { model: "Model", effort: "Effort", permission: "Permissions", skills: "Skills", plugins: "Plugins", mcp: "MCP servers", agents: "Sub-agents", carried: "Its own MCP servers", instructions: "Instructions" },
  },
  instructions: {
    label: "Instructions",
    hint: "Added to its system prompt; saved when you leave the field",
    placeholder: "You review the frontend. Shoot each page at three sizes…",
    /** Under the field: how long it is, in lines and characters. */
    size: (lines: number, chars: number) => `${plural(lines, "line", "lines")} · ${plural(chars, "character", "characters")}`,
  },
  /** Refusals of the store (`PresetError`), said where they happen. */
  errors: {
    blankName: "A preset needs a name",
    nameTaken: (name: string) => `Another preset is already named ${name}`,
    notFound: "This preset was deleted meanwhile",
    blankServer: "An MCP server needs a name and a command",
    reservedServerName: (name: string) => `${name} is dummyPlane's own name: pick another`,
    serverTwice: (name: string) => `This preset already has an MCP server named ${name}`,
    notRead: "The presets could not be read",
  } satisfies Record<PresetErrorCode, string | ((subject: string) => string)>,
  carried: {
    title: "Its own MCP servers",
    hint: "Started for this preset alone; nothing is installed on this PC",
    add: "Add an MCP server",
    edit: (name: string) => `Edit ${name}`,
    remove: (name: string) => `Remove ${name}`,
    name: "Name",
    command: "Command",
    args: "Arguments",
    argsHint: "Separated by spaces. Quote one that holds a space",
    env: "Environment",
    envHint: "One KEY=value a line",
    save: "Save",
    cancel: "Cancel",
    ready: "Ready",
  },
  /** Why a name of the preset is missing, in a row or a terminal's edit panel. */
  missing: {
    count: (n: number) => `${n} missing`,
    reasons: {
      notInstalled: "Not installed in this folder",
      notApproved: "A project MCP server you haven't approved: approve it in Claude to let it run",
      needsPluginSetup: "Its plugin needs a setting first: run /plugin in a Claude terminal",
      commandNotFound: "Its command isn't on this PC",
      reservedName: "Named like dummyPlane's own MCP server: rename it",
      presetDeleted: "Its preset was deleted: it starts without one",
    } satisfies Record<PresetMissingReason, string>,
    /** A missing plugin's offer: Claude's own install, in a terminal on the canvas. */
    installPlugin: "Install",
    installPluginLabel: (plugin: string) => `Install ${plugin} in a terminal`,
    installTitle: (plugin: string) => `Installing ${plugin}`,
    installNoCanvas: "Open a canvas first",
    installFailed: "Could not open the install terminal",
    /** A carried server whose command is not on the PATH: what to install, by the command. */
    install: {
      node: "Needs Node.js (npx): install it from nodejs.org, then restart dummyPlane",
      uv: "Needs uv (uvx): install it from docs.astral.sh/uv, then restart dummyPlane",
      python: "Needs Python: install it from python.org, then restart dummyPlane",
      docker: "Needs Docker: install Docker Desktop, then restart dummyPlane",
      bun: "Needs Bun (bunx): install it from bun.sh, then restart dummyPlane",
      deno: "Needs Deno: install it from deno.com, then restart dummyPlane",
      other: (command: string) => `${command} isn't on the PATH: install it, or give its full path`,
    },
  },
  /** Each template's line (`templates.ts`), by template: what it is for. */
  templateLines: {
    frontendReviewer: "Looks at a builder's page in a headless browser, at three sizes and in each theme, and sends back findings with screenshots",
    // The fleet type templates' role presets (src/fleetTypes/templates): one line each, what the role does.
    harnessEngineer: "Builds a rendered harness of the app outside the repo, a static build with a faked backend and headless Chrome, and proves it with a spike",
    captureEngineer: "Records whole user stories in a design audit's harness: every step's frame, its text and icons, the states and the motion",
    skillScout: "Finds and vets skills for a role whose skill is missing, downloads them outside the repo and installs nothing",
    designAuditor: (skill: string) => `Audits a design audit's captures with one design skill, ${skill}, and nothing else, so the skills can be compared`,
    uxAuditor: "Walks whole user stories in a design audit's captures with the ux-audit skill and reports where a person gets stuck",
    findingsSummariser: "Merges independent reports into one summary: what they agree on, the root causes, the order of work, the user's decisions",
    cardWriter: "Turns the fixes the user agreed to into cards an agent can finish without asking, each with its agent setup",
    bugTriager: "Reads issues, a backlog or tickets and lists the real bugs, each with how to show it, the files suspected and a priority",
    fixer: "Fixes one bug or vulnerability: first a test that fails for its reason, then the smallest change that makes it pass",
    fixVerifier: "Checks a fix it did not write: the test fails without it and passes with it, and no test was deleted, skipped or loosened",
    reviewerCorrectness: "Reviews a change adversarially for correctness: edge cases, state and races, broken contracts, leaked resources",
    reviewerSecurity: "Reviews a change or an attack surface adversarially: outside input followed to a shell, a path, a query or a secret",
    reviewerTests: "Reviews a change's tests adversarially: untested behaviour, assertions that cannot fail, loosened or skipped tests, flakiness",
    reviewerCopy: "Reviews the words a change shows a person: where they are kept, the project's voice and terms, length, plurals, accessible names",
    reviewerPerformance: "Reviews a change adversarially for performance: hot paths, repeated work, blocking waits, unbounded memory, size",
    threatModeller: "Maps where the code can be attacked: entry points, what each reaches, the boundaries and their checks, ranked into surfaces",
    docsChecker: "Compares each claim of a doc with the code and lists what drifted, with the doc's line and the code's line that prove it",
    docsFixer: "Fixes the drift a checker found in one doc, in the doc's own voice, and changes nothing else",
  },
  /**
   * The template menu's row: the name, then this, in one line. Keyed by the template's id; the full line
   * (`templateLines`) is in the dialog a pick opens, and a template without a short one shows its full line, cut.
   */
  templateShorts: {
    "frontend-reviewer": "reviews a page in a headless browser",
    "harness-engineer": "builds a rendered harness of the app",
    "skill-scout": "finds and vets missing skills",
    "capture-engineer": "records user stories for an audit",
    "auditor-unslop": "looks for what reads as generated",
    "auditor-emil-design-eng": "judges motion, feel and small details",
    "auditor-impeccable": "judges hierarchy, layout and finish",
    "auditor-frontend-design": "judges visual direction and character",
    "auditor-design-taste-frontend": "judges taste: copy, edges, sameness",
    "ux-auditor": "reports where a person gets stuck",
    "findings-summariser": "merges reports into one summary",
    "card-writer": "turns agreed fixes into cards",
    "bug-triager": "lists the real bugs in a backlog",
    fixer: "fixes one bug, test first",
    "fix-verifier": "checks a fix it did not write",
    "reviewer-correctness": "reviews a change for correctness",
    "reviewer-security": "reviews a change for security",
    "reviewer-tests": "reviews a change's tests",
    "reviewer-copy": "reviews the words a change shows",
    "reviewer-performance": "reviews a change for performance",
    "threat-modeller": "maps where the code can be attacked",
    "docs-checker": "lists where a doc and the code disagree",
    "docs-fixer": "fixes the drift a checker found",
  } as Readonly<Record<string, string>>,
  /** The list's headings: the presets for any repo, the roles of each fleet type by its name, and a role no type names. */
  templateGroups: { general: "General", fleet: (name: string) => `${name} Fleet`, roles: "Fleet roles" },
  templates: {
    model: "Model",
    effort: "Effort",
    kit: "What it loads",
    checking: "Checking what this PC has…",
    allHere: "Everything it uses is on this PC",
    missingHere: (n: number) => (n === 1 ? "1 thing it uses is missing on this PC" : `${n} things it uses are missing on this PC`),
    /** Under it: missing parts stop nothing. */
    missingNext: (n: number) => (n === 1 ? "You can add the preset now. Its agents start without it until you fix this:" : "You can add the preset now. Its agents start without them until you fix this:"),
  },
  /**
   * The repo's two defaults as plain pickers (`DefaultPresetPickers`): in a bar over the section's list, and at the foot
   * of the pop-up. Their names say what each does, in plain words: the marks keep the short ones.
   */
  pickers: {
    label: "Defaults of this project",
    default: "New agents start from",
    subagents: "Sub-agents with no preset start from",
    none: "No preset",
    /** A preset of another CLI than Claude, in a picker: which one it runs. */
    onCli: (name: string, cli: string) => `${name} (${cli})`,
  },
  /**
   * An agent's proposal (create_preset, update_preset: `./proposals.ts`): the toast and bell entry that tell of it, its
   * card in the section, and what Apply and its Undo say. The agent's reason and sources are its words, shown as data.
   */
  proposals: {
    toldCreate: (agent: string, name: string) => `${agent} proposes a preset, ${name}`,
    toldUpdate: (agent: string, name: string) => `${agent} proposes changes to ${name}`,
    toldNext: "Nothing changes until you apply it",
    review: "Review",
    region: "Proposals from agents",
    titleCreate: (agent: string, name: string) => `${agent} proposes a new preset: ${name}`,
    titleUpdate: (agent: string, name: string) => `${agent} proposes changes to ${name}`,
    why: (agent: string) => `${agent}'s reason`,
    sources: "Sources",
    apply: "Apply",
    decline: "Decline",
    applying: "Applying…",
    /** Under the buttons: nothing is installed, only the preset is saved. */
    nothingInstalled: "Applying saves the preset only. Nothing is installed",
    gone: "This preset was deleted since. Decline the proposal to clear it",
    nothingLeft: "The preset already matches this proposal",
    field: {
      name: "Name",
      description: "What it is for",
      agent: "Agent",
      model: "Model",
      effort: "Effort",
      permission: "Permission",
      skills: "Skills",
      plugins: "Plugins",
      mcpServers: "MCP servers",
      subagents: "Sub-agents",
      carried: "Its own MCP servers",
      instructions: "Instructions",
    },
    now: "Now",
    proposed: "Proposed",
    none: "None",
    router: "Picked for each task",
    cliOwn: "The CLI's own",
    inherits: "None, inherits its parent's",
    added: "Added",
    removed: "Removed",
    /** A carried server's row: what it runs, word for word. */
    runs: "Runs",
    env: "Env",
    /** Beside a permission the proposal loosens. */
    looser: "Looser: it asks you less",
    permissionWord: { ask: "Ask first", edits: "Edit files", work: "Edit and run" } as Readonly<Record<string, string>>,
    /** What the user's Apply did, after the preset's name, as a change of the agent that proposed it. */
    applied: "its proposal is applied",
    appliedCreate: "its new preset is saved",
    applyFailed: "Could not apply the proposal",
    undoGone: "The preset is gone",
    undoChangedSince: "Changed since",
    undoMarked: "It is a default now",
  },
  panel: {
    title: "Presets",
    close: "Close presets",
    edit: "Edit presets",
    /** Over the list while agents' proposals wait (`./proposals.ts`): Review opens the first in Settings. */
    proposals: (n: number) => (n === 1 ? "An agent proposes a preset change" : `Agents propose ${n} preset changes`),
    start: (name: string) => `Start an agent from ${name}`,
    dragHint: "Click to start an agent, or drag it onto the canvas",
    noCanvas: "Open a canvas to start an agent from a preset",
    /** On a tab that is no canvas (Settings, Code Studio): a click brings the last canvas back and starts there. */
    startOnLast: "Starts on your last canvas",
    launchFailed: "Could not start the agent",
    launchNext: "Check the project's folder, then try again",
    /** A preset whose CLI is not on this PC: its row says so, and Install opens the ＋ menu's install step. */
    notInstalled: (cli: string) => `${cli} not installed`,
    install: "Install",
    installLabel: (cli: string) => `Install ${cli}`,
    notInstalledTitle: (cli: string) => `${cli} is not installed`,
    notInstalledNext: "Install it from the ＋ menu",
  },
});
