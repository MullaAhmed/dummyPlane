import { messages } from "@/i18n";
import type { AgentId } from "@/ipc/pty";
import { isAgentCli } from "./capabilities";
import { agentsMessages } from "./messages";

/** A command, by what it does: it is typed once, and each CLI gets it in its own words (`spelledFor`). */
export interface SlashCommand {
  /** What the composer shows and takes: Claude Code's spelling, the one people know. */
  name: string;
  hint: string;
}

/**
 * Each intent in each CLI's own spelling, or null where the CLI has none (it is then left out, and said). Read from
 * each CLI's command list: Codex's, Gemini's (docs), Grok Build's (`04-slash-commands.md`), Qwen's, Cursor's, opencode's
 * and Aider's (agent-neutral plan §2.11). A CLI that opens a picker where the others take a typed word (Codex's
 * `/model`, which asks for the effort in its own menu) has none for that intent. `gemini` has no `/context`, no
 * effort and no fast mode; only Claude Code has Remote Control from a typed command.
 */
type Spellings = Partial<Record<AgentId, string | null>>;
const SPELLINGS = {
  effort: { claude: "/effort", qwen: "/effort", grok: "/effort", aider: "/reasoning-effort" },
  model: { claude: "/model", codex: "/model", gemini: "/model", qwen: "/model", cursor: "/model", grok: "/model", aider: "/model", opencode: "/models" },
  remote: { claude: "/remote-control" },
  compact: { claude: "/compact", codex: "/compact", grok: "/compact", opencode: "/compact", gemini: "/compress", qwen: "/compress", cursor: "/summarize" },
  clear: { claude: "/clear", codex: "/clear", gemini: "/clear", qwen: "/clear", cursor: "/clear", grok: "/clear", aider: "/clear", ollama: "/clear", opencode: "/new" },
  context: { claude: "/context", grok: "/context" },
  usage: { claude: "/usage", codex: "/usage", gemini: "/stats model", qwen: "/stats", cursor: "/usage", grok: "/usage", aider: "/tokens" },
  fast: { claude: "/fast", codex: "/fast", cursor: "/fast" },
  status: { claude: "/status", codex: "/status", qwen: "/status", grok: "/status", gemini: "/stats", cursor: "/context", aider: "/tokens" },
} satisfies Record<string, Spellings>;
type Intent = keyof typeof SPELLINGS;

/** The list, in the order it is offered: each intent under Claude Code's spelling of it. */
export const SLASH_COMMANDS: readonly (SlashCommand & { intent: Intent })[] = (
  [
    ["/effort", "effort", "effort"],
    ["/model", "model", "model"],
    ["/remote-control", "remoteControl", "remote"],
    ["/compact", "compact", "compact"],
    ["/clear", "clear", "clear"],
    ["/context", "context", "context"],
    ["/usage", "usage", "usage"],
    ["/fast", "fast", "fast"],
    ["/status", "status", "status"],
  ] as const
).map(([name, key, intent]) => ({
  name,
  intent,
  get hint() {
    return messages(agentsMessages).slashHints[key];
  },
}));

const intentOf = (name: string) => SLASH_COMMANDS.find((command) => command.name === name.toLowerCase())?.intent;

/** The word of a command typed first ("/compact" of "/compact keep the plan"), and what follows it. */
const splitCommand = (line: string): { word: string; rest: string } => {
  const found = /^(\s*)(\/[\w-]+)([\s\S]*)$/.exec(line);
  return found ? { word: found[2], rest: found[3] } : { word: "", rest: line };
};

/**
 * The line `agent` is typed for `line`: a command of the list in that CLI's own spelling ("/compact" is "/compress" to
 * Gemini), anything else as written. Null when the command is one of the list that the CLI has no word for.
 */
export function spelledFor(agent: AgentId, line: string): string | null {
  const { word, rest } = splitCommand(line);
  const intent = word ? intentOf(word) : undefined;
  if (!intent) return line;
  const spelling = (SPELLINGS[intent] as Spellings)[agent];
  return spelling ? `${spelling}${rest}` : null;
}

/** A command of the list as offered for the CLIs a message is addressed to. */
export interface OfferedCommand extends SlashCommand {
  /** The CLIs that take it, among those addressed; all of them when none is addressed yet. */
  takers: AgentId[];
  /** How many CLIs are addressed. */
  of: number;
}

/**
 * The list for `agents`, the CLIs a message is addressed to (one entry per terminal): every command at least one takes,
 * the ones all take first. A command only some take says so (`takers` is shorter than `of`) and goes to those alone.
 * With nobody addressed yet, every command, as no CLI is left out.
 */
export function offeredFor(agents: readonly AgentId[]): OfferedCommand[] {
  const offered = SLASH_COMMANDS.map((command) => {
    const takers = agents.length === 0 ? [] : [...new Set(agents)].filter((agent) => (SPELLINGS[command.intent] as Spellings)[agent]);
    return { name: command.name, get hint() { return command.hint; }, takers, of: new Set(agents).size };
  });
  const everyone = (command: OfferedCommand) => command.of === 0 || command.takers.length === command.of;
  const listed = offered.filter((command) => command.of === 0 || command.takers.length > 0);
  return [...listed.filter(everyone), ...listed.filter((command) => !everyone(command))];
}

/** "/effort ultracode": a command for the agents' CLI, not a request in words nor a path ("/usr/bin/make"). */
export function isSlashCommand(text: string): boolean {
  return /^\s*\/[\w-]+(?=\s|$)/.test(text);
}

/** A command after mentions that did not resolve ("@cyborg/ /clear"): it still must not go to the selection. */
export function isCommandAfterMentions(text: string): boolean {
  return /^(?:\s*@\S+\s)*\s*\/[\w-]+(?=\s|$)/.test(text);
}

/** A command of the list typed in full: Enter sends it rather than completing it. */
export function isKnownCommand(name: string): boolean {
  return SLASH_COMMANDS.some((command) => command.name === name);
}

/** The `/word` typed at the caret at the start of the command, after its mentions only. */
export function commandAt(text: string, caret: number): { start: number; query: string } | null {
  const match = /^((?:\s*@\S+\s)*\s*)\/([\w-]*)$/.exec(text.slice(0, caret));
  return match ? { start: match[1].length, query: match[2] } : null;
}

/** The commands whose name starts with the query, then those containing it; of `list` (the whole list, by default). */
export function matchCommands<C extends SlashCommand = SlashCommand>(query: string, list: readonly C[] = SLASH_COMMANDS as unknown as readonly C[]): C[] {
  const wanted = query.toLowerCase();
  const name = (command: SlashCommand) => command.name.slice(1);
  const starts = list.filter((c) => name(c).startsWith(wanted));
  const contains = list.filter((c) => !name(c).startsWith(wanted) && name(c).includes(wanted));
  return [...starts, ...contains];
}

/** A terminal without an agent would run `/effort` as a program. */
export function takesCommands(agent: AgentId): boolean {
  return isAgentCli(agent);
}
