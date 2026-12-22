import { effectiveLaunch, presetApplies, presetAsExtras, presetLaunchKey, presetOfAgent, samePresetKey } from "@/agentPresets/fingerprint";
import { presetLaunchOf } from "@/agentPresets/ipc";
import type { AgentPreset } from "@/agentPresets/types";
import { readExtensionChoice } from "@/ipc/claudeExtensions";
import { readSubagentExtras } from "@/ipc/subagentExtras";
import { STORED_FLEET_ROLE, type AgentId, type AgentLaunch, type OllamaLaunch, type ShellKind, type SpawnSpec } from "@/ipc/pty";
import { can, isAgentCli, startsWithOwnId } from "@/agents/capabilities";
import { AGENTS } from "@/agents/catalog";
import { effortTaken } from "@/agents/modelEfforts";
import { LAUNCH_SETTING_KEYS, type LaunchSettings, type TerminalPayload } from "@/nodes/types";
import { profileNamed } from "@/accounts/store";
import { messages } from "@/i18n";
import { CLAUDE_MODEL_NAME } from "@/mission/router";
import { nodesMessages } from "@/nodes/messages";
import { launchPermission } from "@/nodes/terminalView";
import { withoutFields } from "@/nodes/wentWithout";

/** How "Relancer" starts a Claude terminal; other agents ignore it. */
export type LaunchMode = "new" | "resume" | "continue";

export const SHELL_LABELS: Record<ShellKind, string> = {
  // Read when used, so they follow the language.
  get default() {
    return messages(nodesMessages).shells.default;
  },
  powershell: "PowerShell",
  pwsh: "PowerShell 7",
  get cmd() {
    return messages(nodesMessages).shells.cmd;
  },
  gitbash: "Git Bash",
  wsl: "WSL",
};

/**
 * The shells `agent` can start in. WSL opens a plain Shell or runs a Custom command only: an agent's command line
 * carries Windows paths and programs a Linux shell cannot use (pty `launch_shell` starts it in the default shell).
 */
export function shellsFor(agent: AgentId, shells: readonly ShellKind[]): ShellKind[] {
  return agent === "shell" || agent === "custom" ? [...shells] : shells.filter((shell) => shell !== "wsl");
}

/** "Claude · dummyplane": the agent and the last folder of the working directory. */
export function defaultTitle(agent: AgentId, cwd: string): string {
  const folder = cwd.split(/[\\/]/).filter(Boolean).pop();
  return folder ? `${AGENTS[agent].label} · ${folder}` : AGENTS[agent].label;
}

/** The app gave this title, not the person: it follows the folder and the agent. A plain terminal was titled "Shell" through v0.11. */
export const isDefaultTitle = (title: string, agent: AgentId, cwd: string): boolean => {
  const given = defaultTitle(agent, cwd);
  return title === given || (agent === "shell" && title === given.replace(AGENTS.shell.label, "Shell"));
};

export interface LaunchInput {
  title: string;
  cwd: string;
  agent: AgentId;
  command: string;
  shell: ShellKind;
  ollama?: OllamaLaunch;
  oneShot?: boolean;
  accountId?: string;
}

/** The payload of a new terminal; a CLI that is started on an id gets its own conversation id. */
export function newTerminalPayload(input: LaunchInput, name = ""): TerminalPayload {
  const payload: TerminalPayload = {
    title: input.title.trim() || defaultTitle(input.agent, input.cwd),
    name,
    agent: input.agent,
    cwd: input.cwd,
    shell: input.shell,
    command: input.command.trim(),
  };
  if (startsWithOwnId(input.agent)) payload.sessionId = crypto.randomUUID();
  if (input.agent === "ollama" && input.ollama) payload.ollama = input.ollama;
  if (input.oneShot) payload.oneShot = true;
  if (input.agent === "claude" && input.accountId) payload.accountId = input.accountId;
  return payload;
}

/** The launch settings the edit panel can give a terminal's CLI. */
export type LaunchSetting = "model" | "effort" | "permission";

/**
 * Whether a launch of `agent` reads this setting: its cell is built, so its adapter turns it into a flag. Ollama's model is
 * its own picker's (the `ollama` block), and a Shell or a Custom command has none.
 */
export const takesSetting = (agent: AgentId, setting: LaunchSetting): boolean => isAgentCli(agent) && agent !== "ollama" && can(agent, setting);

/**
 * The launch settings a launch of `payload` reads: each CLI's own (the ones its cells say it takes), and the account of
 * Claude's profile. Its agent preset, read from the presets loaded, is one of them (`presetLaunchKey`): editing the preset
 * offers its running terminals a restart, as any of these does.
 */
export const launchSettingsOf = (payload: TerminalPayload): LaunchSettings => {
  const { agent } = payload;
  const settings: LaunchSettings = {
    cwd: payload.cwd,
    shell: payload.shell,
    command: agent === "custom" ? payload.command : "",
    model: takesSetting(agent, "model") ? (payload.model ?? "") : "",
    effort: takesSetting(agent, "effort") ? (effortTaken(payload) ?? "") : "",
    permission: takesSetting(agent, "permission") ? (launchPermission(payload, payload.permission) ?? "") : "",
    accountId: agent === "claude" ? (payload.accountId ?? "") : "",
  };
  const preset = presetLaunchKey(payload);
  if (preset) settings.preset = preset;
  // Only when one is named: a start noted before output styles reads the same as one that names none.
  const outputStyle = outputStyleOf(payload);
  if (outputStyle) settings.outputStyle = outputStyle;
  return settings;
};

/** Whether two launches read the same settings. */
export const sameLaunch = (a: LaunchSettings, b: LaunchSettings): boolean =>
  LAUNCH_SETTING_KEYS.every((key) => a[key] === b[key]) && samePresetKey(a.preset, b.preset) && (a.outputStyle ?? "") === (b.outputStyle ?? "");

/**
 * Whether a launch of `payload` takes an output style: a Claude agent's. A Fleet's session and a Manager answer as
 * their roles say. The one rule its edit panel's row, its launch settings and its spawn spec all follow, so that
 * no change restarts a terminal for a style its launch would leave out.
 */
export const takesOutputStyle = (payload: TerminalPayload): boolean => payload.agent === "claude" && !payload.role;

/** The output style a launch of `payload` names, if any. */
export const outputStyleOf = (payload: TerminalPayload): string | undefined => (takesOutputStyle(payload) ? payload.outputStyle || undefined : undefined);

/**
 * A fresh conversation of `agent`'s CLI: an id of its own for one that is started on an id (Claude, Gemini, Grok Build),
 * none for one that names its own once it has saved it (Codex), and none of the previous one's steps nor report.
 */
export function newConversation(agent: AgentId): Partial<TerminalPayload> {
  return { sessionId: startsWithOwnId(agent) ? crypto.randomUUID() : undefined, steps: undefined, lastReport: undefined };
}

/** A conversation it can take up again: its CLI resumes one, and the terminal holds its id (given at start, or learnt). */
export function canResume(payload: TerminalPayload): boolean {
  // A chat's conversation is the engine's thread: no process to resume, so it stays out of every offer that gates on this.
  if (payload.engine) return false;
  return can(payload.agent, "resume") && Boolean(payload.sessionId);
}

/** How "Relaunch" starts it: on its conversation when it has one, anew otherwise. */
export const relaunchMode = (payload: TerminalPayload): LaunchMode => (canResume(payload) ? "resume" : "new");

/**
 * Another agent in the same terminal: the steps, the report and a one-shot mark go with the old one, and so does the
 * conversation, which is the old CLI's: a CLI that is started on an id gets one of its own. The agent is the user's choice: what `fromShell` followed is over, and so is a
 * spawner's pick of skills, MCP servers and plugins, named in the old CLI's words, and the model and effort chosen for
 * the old one (another CLI's flag would carry a model name it does not know), and its preset, which is the old CLI's.
 */
export function switchedAgent(payload: TerminalPayload, agent: AgentId): Partial<TerminalPayload> {
  const left = { agent, steps: undefined, lastReport: undefined, oneShot: undefined, fromShell: undefined, extras: undefined, presetMissing: undefined, ...withoutFields({}), model: undefined, effort: undefined, outputStyle: undefined };
  if (agent === payload.agent) return left;
  // A preset runs on one CLI: the old one's is not the new one's.
  return { ...left, presetId: undefined, sessionId: startsWithOwnId(agent) ? crypto.randomUUID() : undefined };
}

/**
 * The spawn spec of a launch of `payload`. `preset`: its agent preset as read for this launch (`launchPresetOf`):
 * its model, effort and permission under the terminal's own, its sets, carried servers and instructions in
 * `claude.preset`. Ignored for a terminal it does not apply to (`presetApplies`: a fleet's, a Manager's, another CLI).
 */
export function buildSpawnSpec(payload: TerminalPayload, mode: LaunchMode, preset?: AgentPreset): SpawnSpec {
  const spec: SpawnSpec = { cwd: payload.cwd, shell: payload.shell, agent: payload.agent, command: payload.command };
  // One id for both shapes of the launch: a terminal of a CLI that is started on an id, and has none, is given one here.
  const session = payload.sessionId ?? (startsWithOwnId(payload.agent) ? crypto.randomUUID() : undefined);
  const launch = launchBlock(payload, mode, preset, session);
  if (launch) spec.launch = launch;
  if (payload.agent === "claude") {
    spec.claude = { mode, sessionId: session ?? crypto.randomUUID(), title: payload.title, role: payload.role ?? "agent" };
    if (payload.remoteControl) spec.claude.remoteControl = payload.name || payload.title;
    const applied = appliedPreset(payload, preset);
    const { model, effort, permission } = effectiveLaunch(payload, applied);
    if (model) spec.claude.model = model;
    if (effort) spec.claude.effort = effort;
    // In terminal view, its chat's mode as Claude's own (`@/nodes/terminalView`).
    const named = launchPermission(payload, permission);
    if (named) spec.claude.permission = named;
    if (payload.decider) spec.claude.decider = true;
    if (applied) spec.claude.preset = presetLaunchOf(applied);
    if (payload.linear) spec.claude.linear = true;
    const extensions = readExtensionChoice(payload.extensions);
    if (extensions) spec.claude.extensions = extensions;
    const outputStyle = outputStyleOf(payload);
    if (outputStyle) spec.claude.outputStyle = outputStyle;
    const extras = readSubagentExtras(payload.extras);
    if (extras) spec.claude.extras = extras;
    // The profile's folder if it still exists, else the default account.
    const profile = profileNamed(payload.accountId);
    if (profile) spec.claude.configDir = profile.configDir;
  }
  if (payload.agent === "codex") {
    // Its role, its mission's permission and its night's Linear, as for Claude; Claude's model names mean nothing to it.
    spec.codex = { role: payload.role ?? "agent" };
    if (mode !== "new" && payload.sessionId) spec.codex.sessionId = payload.sessionId;
    if (payload.permission) spec.codex.permission = payload.permission;
    if (payload.linear) spec.codex.linear = true;
    // A Claude model (an edit panel's, kept from a Claude past) is never Codex's: its own model, or the router's from Settings' map.
    if (payload.model && !CLAUDE_MODEL_NAME.test(payload.model)) spec.codex.model = payload.model;
    // What its spawner picked, in Codex's names: another agent chosen by hand drops it (`switchedAgent`).
    const extras = readSubagentExtras(payload.extras);
    if (extras) spec.codex.extras = extras;
  }
  if (payload.agent === "ollama" && payload.ollama) spec.ollama = payload.ollama;
  return spec;
}

/** The agent preset a launch applies: the one read for it, when it is this terminal's and applies to it (`presetApplies`). */
const appliedPreset = (payload: TerminalPayload, preset?: AgentPreset): AgentPreset | undefined =>
  preset && presetApplies(payload) && preset.id === payload.presetId && presetOfAgent(preset, payload) ? preset : undefined;

/**
 * The launch block of a terminal's CLI, the same shape for each: what it is for, what a mission lets it do, its model,
 * the conversation it takes up. A CLI whose adapter reads none of it yet (Gemini, Qwen, Cursor, opencode, Aider) is
 * started as before. What is Claude's own stays Claude's: its effort, preset, extensions, account and its Remote
 * Control; a sub-agent's pick goes only to the two CLIs that apply one. A Shell, a Custom command and Ollama (its own
 * `ollama` block) have none.
 */
function launchBlock(payload: TerminalPayload, mode: LaunchMode, preset: AgentPreset | undefined, session: string | undefined): AgentLaunch | undefined {
  const { agent } = payload;
  if (!isAgentCli(agent) || agent === "ollama") return undefined;
  const launch: AgentLaunch = { mode, title: payload.title, role: payload.role ?? "agent" };
  if (payload.linear) launch.linear = true;
  // Nobody is at its terminal to answer a first-run question about the folder (a CLI that can skip it does).
  if (payload.spawnedBy || payload.role) launch.byAgent = true;
  if (payload.underChat) launch.underChat = true;
  if (agent === "claude") {
    if (session) launch.sessionId = session;
    if (payload.remoteControl) launch.remoteControl = payload.name || payload.title;
    const applied = appliedPreset(payload, preset);
    const { model, effort, permission } = effectiveLaunch(payload, applied);
    if (model) launch.model = model;
    if (effort) launch.effort = effort;
    const named = launchPermission(payload, permission);
    if (named) launch.permission = named;
    if (payload.decider) launch.decider = true;
    if (applied) launch.preset = presetLaunchOf(applied);
    const extensions = readExtensionChoice(payload.extensions);
    if (extensions) launch.extensions = extensions;
    const outputStyle = outputStyleOf(payload);
    if (outputStyle) launch.outputStyle = outputStyle;
    const profile = profileNamed(payload.accountId);
    if (profile) launch.configHome = profile.configDir;
  } else {
    // A CLI that is started on an id is given it, new or not; the thread a CLI saved (Codex's) is its conversation to
    // take up, and none starts a new one. A Claude model is never another CLI's.
    if (startsWithOwnId(agent) && session) launch.sessionId = session;
    else if (agent === "codex" && mode !== "new" && payload.sessionId) launch.sessionId = payload.sessionId;
    // Its preset, when it has one of its own CLI: the terminal's own settings over the preset's.
    const applied = appliedPreset(payload, preset);
    const { model, effort, permission } = effectiveLaunch(payload, applied);
    if (permission) launch.permission = permission;
    if (model && !CLAUDE_MODEL_NAME.test(model)) launch.model = model;
    // The level its CLI takes (Codex's `-c model_reasoning_effort=`), while the panel's Effort row would show it: one
    // whose cell is not built, or whose row is hidden (its models unread, a model that takes no such level), reads none.
    const taken = effortTaken({ ...payload, model, effort });
    if (taken) launch.effort = taken;
    if (applied && can(agent, "instructions")) launch.preset = presetLaunchOf(applied);
    // Codex takes a preset's lists as a sub-agent's pick (`extras`), the terminal's own pick of a kind over the preset's.
    if (applied && agent === "codex") {
      const own = readSubagentExtras(payload.extras);
      launch.extras = { ...presetAsExtras(applied), ...own };
    }
  }
  if (agent === "claude" || (agent === "codex" && !launch.extras)) {
    const extras = readSubagentExtras(payload.extras);
    if (extras) launch.extras = extras;
  }
  return launch;
}

/**
 * What a launch gains once its spec is built: it goes in the launch block and in the older block of Claude or Codex,
 * which that block replaces within a release. A preset's hint is Claude's; a scratch folder goes to the CLIs that take
 * `--add-dir` (Claude and Codex, which read it from the launch block alone); a fleet type's block goes to the two CLIs
 * that carry a Fleet.
 */
export function amendLaunch(spec: SpawnSpec, change: { presetsHint?: true; fleetType?: string; addDirs?: string[] }) {
  const { launch } = spec;
  if (spec.claude) {
    if (change.presetsHint) spec.claude.presetsHint = true;
    if (change.addDirs?.length) spec.claude.addDirs = change.addDirs;
  }
  if (launch && spec.claude && change.presetsHint) launch.presetsHint = true;
  if (launch && can(spec.agent, "addDirs") && change.addDirs?.length) launch.addDirs = change.addDirs;
  if (change.fleetType) {
    if (spec.claude) spec.claude.fleetType = change.fleetType;
    if (spec.codex) spec.codex.fleetType = change.fleetType;
    if (launch && (spec.claude || spec.codex)) launch.fleetType = change.fleetType;
  }
}


/** A fleet's brain: its CLI (Claude or Codex: fleet/fleetAgent.ts) in the project folder, with the manager's role. */
export function fleetSession(name: string, options: { cwd: string; shell: ShellKind }, agent: AgentId = "claude"): TerminalPayload {
  return { ...newTerminalPayload({ title: name, cwd: options.cwd, agent, command: "", shell: options.shell }, name), role: STORED_FLEET_ROLE };
}
