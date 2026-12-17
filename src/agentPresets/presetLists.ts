import type { ExtensionKind, ExtensionRowState } from "@/canvas/ExtensionList";
import type { ExtensionItem } from "@/ipc/claudeExtensions";
import type { agentPresetsMessages } from "./messages";
import type { AgentPreset, AgentPresetPatch, PresetMissing, PresetMissingKind } from "./types";

/*
 * A preset's skills, plugins, MCP servers and subagents as the edit panel's lists show them (`ExtensionListView`).
 * A preset is a FIXED SET: an item is on when the preset names it, off otherwise, whatever the user's settings say.
 * A plugin's own skills, MCP servers and subagents follow their plugin; dummyPlane's own server is always on. A name
 * the preset holds that this folder lacks is a row of its own, missing, still on: turning it off drops the name.
 */

/** The preset's field for a list's kind. */
export const PRESET_FIELD = { skills: "skills", plugins: "plugins", mcp: "mcpServers", agents: "subagents" } as const satisfies Record<ExtensionKind, keyof AgentPreset>;

/** The kind a launch's missing item names, for a list's kind. */
export const MISSING_KIND = { skills: "skill", plugins: "plugin", mcp: "mcpServer", agents: "subagent" } as const satisfies Record<ExtensionKind, PresetMissingKind>;

export const presetNames = (preset: AgentPreset, kind: ExtensionKind): readonly string[] => preset[PRESET_FIELD[kind]];

/** Whether an item follows its plugin (a plugin's skill, MCP server or subagent): its plugin decides, not the preset's list. */
const followsPlugin = (item: ExtensionItem) => item.fixed === "plugin" || item.source === "plugin";

/** What comes with the preset's plugins in a kind (a plugin's skills, servers, subagents): on, though the preset names none of it. */
export const withPlugins = (installed: readonly ExtensionItem[], preset: AgentPreset): ExtensionItem[] =>
  installed.filter((item) => item.fixed !== "own" && followsPlugin(item) && item.plugin !== undefined && preset.plugins.includes(item.plugin));

export interface PresetRowWords {
  ownServer: string;
  followsPlugin: string;
  pluginOff: string;
  missing: (missing: PresetMissing | undefined) => string;
}

/** How one installed item stands under a preset. */
export function presetRowState(kind: ExtensionKind, item: ExtensionItem, preset: AgentPreset, words: PresetRowWords): ExtensionRowState {
  if (item.fixed === "own") return { on: true, locked: true, why: words.ownServer };
  if (followsPlugin(item)) {
    const on = item.plugin ? preset.plugins.includes(item.plugin) : false;
    return { on, locked: true, why: on ? words.followsPlugin : words.pluginOff };
  }
  return { on: presetNames(preset, kind).includes(item.id), locked: false };
}

/**
 * The rows of a kind: what this folder has, then each name the preset holds that it lacks, as an item of its own
 * (its source unknown: the row says it is missing instead). `missingOf` gives the launch's reason when it knows one.
 */
export function presetRows(kind: ExtensionKind, installed: readonly ExtensionItem[], preset: AgentPreset): { items: ExtensionItem[]; missingNames: Set<string> } {
  const ids = new Set(installed.map((item) => item.id));
  const missingNames = new Set(presetNames(preset, kind).filter((name) => !ids.has(name)));
  const ghosts: ExtensionItem[] = [...missingNames].map((name) => ({ id: name, name, source: "user", enabled: false }));
  return { items: [...installed, ...ghosts], missingNames };
}

/**
 * The patch that switches `items` to `on` in a preset's kind, from its names now: one change, so Select all is one
 * save. A name never shown (a search narrowed the list) stays as it is.
 */
export function presetSwitch(preset: AgentPreset, kind: ExtensionKind, items: readonly ExtensionItem[], on: boolean): AgentPresetPatch | null {
  const names = presetNames(preset, kind);
  const changing = items.filter((item) => !item.fixed && !(item.source === "plugin" && kind !== "plugins") && names.includes(item.id) !== on);
  if (changing.length === 0) return null;
  const ids = new Set(changing.map((item) => item.id));
  const next = on ? [...names, ...changing.map((item) => item.id)] : names.filter((name) => !ids.has(name));
  return { [PRESET_FIELD[kind]]: next };
}

/** The launch's missing item for a name of a kind, if it reported one. */
export function missingFor(missing: readonly PresetMissing[] | null, kind: PresetMissingKind, name: string): PresetMissing | undefined {
  return missing?.find((m) => m.kind === kind && m.name === name);
}

/** Why a name the preset holds is missing here, whole: for a carried server's command, what to install. */
export function missingText(item: PresetMissing | undefined, words: (typeof agentPresetsMessages)["missing"]): string {
  if (!item) return words.reasons.notInstalled;
  if (item.reason === "commandNotFound") {
    const command = item.detail ?? "";
    const hint = installHintOf(command);
    return hint === "other" ? words.install.other(command || item.name) : words.install[hint];
  }
  return words.reasons[item.reason];
}

/** What a missing command needs: the family it belongs to, so the line can say what to install. */
export type InstallHint = "node" | "uv" | "python" | "docker" | "bun" | "deno" | "other";

export function installHintOf(command: string): InstallHint {
  const base = (command.trim().split(/[\\/]/).pop() ?? "").toLowerCase().replace(/\.(exe|cmd|bat)$/, "");
  if (["npx", "node", "npm", "pnpm", "yarn"].includes(base)) return "node";
  if (["uvx", "uv"].includes(base)) return "uv";
  if (["python", "python3", "py", "pip", "pipx"].includes(base)) return "python";
  if (base === "docker") return "docker";
  if (["bun", "bunx"].includes(base)) return "bun";
  if (base === "deno") return "deno";
  return "other";
}

/**
 * Arguments as typed on one line: split on spaces, a part in double quotes kept whole. The reverse of `joinArgs`.
 */
export function splitArgs(line: string): string[] {
  const args: string[] = [];
  const pattern = /"([^"]*)"|(\S+)/g;
  for (let match = pattern.exec(line); match; match = pattern.exec(line)) args.push(match[1] ?? match[2]);
  return args;
}

export const joinArgs = (args: readonly string[]): string => args.map((arg) => (arg === "" || /\s/.test(arg) ? `"${arg}"` : arg)).join(" ");

/** `KEY=value` lines, a blank or keyless line dropped. The reverse of `joinEnv`. */
export function splitEnv(text: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const at = line.indexOf("=");
    const key = at > 0 ? line.slice(0, at).trim() : "";
    if (key) env[key] = line.slice(at + 1);
  }
  return env;
}

export const joinEnv = (env: Record<string, string>): string =>
  Object.entries(env)
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");

/** How many of each kind a preset names, said, the kinds it names none of left out (its carried servers count as MCP servers). */
export function presetCounts(preset: AgentPreset, words: (typeof agentPresetsMessages)["counts"]): string[] {
  const servers = preset.mcpServers.length + preset.carriedMcpServers.length;
  return [
    preset.skills.length > 0 && words.skills(preset.skills.length),
    preset.plugins.length > 0 && words.plugins(preset.plugins.length),
    servers > 0 && words.mcpServers(servers),
    preset.subagents.length > 0 && words.subagents(preset.subagents.length),
  ].filter((line): line is string => Boolean(line));
}

/**
 * A preset's facts in one line for a list: its model when it names one, then what it loads, joined by " · ". Each fact
 * holds together (no-break spaces), so a narrow row wraps between facts, never inside one ("9 / subagents").
 */
export function presetFacts(preset: AgentPreset, words: (typeof agentPresetsMessages)["counts"], model: string | null): string {
  return [model, ...presetCounts(preset, words)]
    .filter((fact): fact is string => Boolean(fact))
    .map((fact) => fact.replace(/ /g, "\u00a0"))
    .join(" · ");
}

/** The first of "name", "name (2)", "name (3)"… that no preset has, whatever the case. */
export function freeName(name: string, presets: readonly AgentPreset[]): string {
  const taken = (candidate: string) => presets.some((p) => p.name.trim().toLowerCase() === candidate.toLowerCase());
  if (!taken(name)) return name;
  for (let n = 2; ; n += 1) if (!taken(`${name} (${n})`)) return `${name} (${n})`;
}
