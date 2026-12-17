import { defineMessages, plural } from "@/i18n";

/**
 * What the agents read of their repo's presets (`./presetTools.ts`): the tools' descriptions, their answers and their
 * refusals. create_preset and update_preset only propose: the user applies or declines in Settings › Agent presets
 * (`@/agentPresets/proposals`), and the agent hears the answer typed in its terminal (`@/agentPresets/proposalNews`).
 */
export const presetMessages = defineMessages({
  tools: {
    listPresets:
      "This repo's agent presets, the kits the user set up for one kind of agent (model, effort, permission, skills, plugins, MCP servers, subagents, instructions): each with its CLI, its marks (Default: new terminals start from it; Sub-agent default: a sub-agent opened with neither preset nor lists gets it) and what it sets, then the proposals of yours that wait for the user. " +
      "With preset, that one alone, its instructions whole. spawn_agent's preset takes only presets whose agent is claude.",
    listPreset: "Optional: a preset's name: that one alone, with its whole instructions.",
    createPreset:
      "Propose a new preset for this repo. Nothing is saved: the user sees your proposal in Settings › Agent presets, with your reason and sources, and applies or declines it; you hear the answer typed into your terminal. " +
      "Propose one for a kind of sub-task the repo keeps needing that no preset fits; read preset_guide first (topic research before proposing extras found on the web). Never install anything to make it work: a name this folder lacks is saved and shown missing, for the user to install.",
    updatePreset:
      "Propose changes to one of this repo's presets. Nothing is saved: the user sees the change field by field in Settings › Agent presets, with your reason and sources, and applies or declines it; you hear the answer typed into your terminal. " +
      "Only the fields you give change. A list you give replaces the preset's whole list: send it whole, as list_presets shows it, with your additions and without your removals. \"\" clears model, effort or permission. A new proposal for the same preset replaces your earlier one.",
    presetGuide:
      "dummyPlane's guides to presets. topic choose (the default): which preset to name in spawn_agent for a sub-task, when the Sub-agent default applies, and when to give skills, mcp_servers and plugins instead; read it before your first spawn_agent in a repo with presets. " +
      "topic research: how to research better skills, plugins, MCP servers and models for a preset on the web, vet them, and propose them with create_preset or update_preset; read it before you start.",
    guideTopic: "choose (the default) or research.",
    name: "The preset's name, unique in the repo whatever its case: spawn_agent's preset names it.",
    rename: "Optional: a new name, unique in the repo.",
    preset: "The preset to change, by its name as list_presets gives it.",
    reason: "Why, in one to three sentences the user reads beside the change: what the preset is for and what this brings. At most 1,000 characters.",
    agent: "Optional: the CLI it runs (claude, the default for a new preset, codex, gemini or grok). spawn_agent's preset takes only presets whose agent is claude.",
    model: "Optional: a model id or alias the CLI takes (for agent claude: opus, sonnet, haiku or a model id). \"\": none, the model router decides from spawn_agent's level.",
    effort: "Optional: the CLI's effort (low, medium, high, xhigh, max; ultra on codex). \"\": the CLI's own.",
    permission:
      "Optional: ask (the user approves edits and commands), edits (edits without asking), work (edits and commands without asking). A preset's permission wins over its parent's: propose work only when the role cannot do without it, and say why. \"\": none, it inherits.",
    skills: "Optional: the skills it gets, by name, as installed_extras lists them. The whole list.",
    plugins: "Optional: the plugins it gets, as name@marketplace. The whole list; a plugin brings its own skills and MCP servers.",
    mcpServers: "Optional: the installed MCP servers it gets, by name, as installed_extras lists them. The whole list.",
    subagents: "Optional: the subagents it may use, by name (agent claude only). The whole list.",
    carried:
      "Optional: MCP servers the preset brings itself, run with the session alone and never installed in the user's config: each {name, command, args, env}, a stdio server whose command is on the PATH (such as npx). The whole list: a server you send again without env keeps the env it has. The user sees each command line before applying.",
    description: "Optional: what the preset is for and when to use it, in one line the user and other agents read in lists (at most 200 characters). \"\" for none.",
    instructions: "Optional: text added to its system prompt: its role, how it works, what it never does. At most 20,000 characters. \"\" for none.",
    sources: "Optional: the web pages your proposal rests on (http or https), at most 10: the user sees them as links.",
  },
  list: {
    none: "This repo has no presets yet. create_preset proposes one, which the user approves.",
    marks: (defaultName: string | null, subagentName: string | null) =>
      `Default: ${defaultName ?? "none"}. Sub-agent default: ${subagentName ?? "none"}.`,
    count: (n: number) => `${plural(n, "preset", "presets")} (spawn_agent's preset takes only presets whose agent is claude):`,
    router: "router decides",
    cliEffort: "CLI's own",
    inherits: "none, inherits",
    nothing: "none",
    defaultMark: " [Default]",
    subagentMark: " [Sub-agent default]",
    description: "for",
    model: "model",
    effort: "effort",
    permission: "permission",
    skills: "skills",
    plugins: "plugins",
    mcpServers: "mcp_servers",
    subagents: "subagents",
    carried: "carried MCP servers",
    envKeys: (keys: string) => `env ${keys}`,
    instructions: "instructions",
    noInstructions: "none",
    yours: (n: number) => `Your ${plural(n, "proposal", "proposals")} waiting for the user:`,
    yourCreate: (name: string) => `- a new preset "${name}"`,
    yourUpdate: (name: string) => `- changes to "${name}"`,
    more: (n: number) => `… and ${plural(n, "more preset", "more presets")}: list_presets with preset reads one.`,
  },
  proposed: {
    create: (name: string) => `Proposed: a new preset "${name}". Nothing is saved until the user applies it in Settings › Agent presets.`,
    update: (name: string) => `Proposed: changes to the preset "${name}". Nothing is saved until the user applies them in Settings › Agent presets.`,
    replaced: "It replaces your earlier proposal for it.",
    next: (name: string) =>
      `The user's answer is typed into your terminal as "[dummyPlane] The user applied your proposal…" or "…declined…": do not wait or poll, carry on. Once applied, spawn_agent with preset "${name}" opens from it at once, this session included (presets whose agent is claude only).`,
  },
  /** The user's answer, typed into the proposing agent's terminal after "[dummyPlane] " (`@/agentPresets/proposalNews`). */
  told: {
    appliedCreate: (name: string) => `The user applied your proposal: the preset "${name}" is saved. spawn_agent with preset "${name}" opens from it now (presets whose agent is claude only).`,
    appliedUpdate: (name: string) => `The user applied your proposed changes to the preset "${name}": they are saved. Terminals already running from it keep their setup until restarted.`,
    declinedCreate: (name: string) => `The user declined your proposal of a new preset "${name}": nothing was saved. Do not propose the same again.`,
    declinedUpdate: (name: string) => `The user declined your proposed changes to the preset "${name}": nothing was changed. Do not propose the same again.`,
  },
  refused: {
    noProject: "Not done: your terminal belongs to no project, and presets are a project's.",
    unread: "Not done: this repo's presets could not be read. Try again later.",
    unknownPreset: (name: string, names: readonly string[]) =>
      names.length ? `No preset is named "${name}". This repo's presets: ${names.join(", ")}.` : `No preset is named "${name}": this repo has none. create_preset proposes one.`,
    blank: (arg: string) => `Not proposed: ${arg} is required and cannot be blank.`,
    tooLong: (arg: string, max: number) => `Not proposed: ${arg} is longer than ${max.toLocaleString("en")} characters.`,
    notText: (arg: string) => `Not proposed: ${arg} must be a text.`,
    notList: (arg: string) => `Not proposed: ${arg} must be a list of names (texts).`,
    oneOf: (arg: string, values: readonly string[]) => `Not proposed: ${arg} must be one of ${values.join(", ")}, or null.`,
    agentOneOf: (values: readonly string[]) => `Not proposed: agent must be one of ${values.join(", ")}.`,
    carried: (index: number) => `Not proposed: carried_mcp_servers[${index}] must be {name, command, args (texts), env (texts by name)}, with a name and a command.`,
    sources: (max: number) => `Not proposed: sources must be at most ${max} web addresses, each starting with http:// or https://.`,
    nothingChanges: (name: string) => `Not proposed: nothing you gave differs from the preset "${name}" as it is.`,
    tooMany: (max: number) => `Not proposed: ${max} proposals already wait for the user in this repo. Ask them to answer some first.`,
    nameTaken: (name: string) => `Not proposed: this repo already has a preset named "${name}". Pick another name, or propose changes to it with update_preset.`,
    blankName: "Not proposed: the name cannot be blank.",
    blankServer: (name: string) => `Not proposed: the carried MCP server ${name ? `"${name}" ` : ""}needs a name and a command.`,
    reservedServerName: (name: string) => `Not proposed: a carried MCP server cannot be named "${name}" (the dummyplane and claude-in-chrome servers keep their names).`,
    serverTwice: (name: string) => `Not proposed: two carried MCP servers are named "${name}".`,
    notFound: "Not proposed: that preset is gone. list_presets shows the repo's presets now.",
    unknownTopic: (topics: readonly string[]) => `No such guide: topic is one of ${topics.join(", ")}.`,
  },
});
