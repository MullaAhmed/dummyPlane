import { presetAgents } from "@/agents/capabilities";
import type { AgentId, Permission } from "@/ipc/pty";
import { readEffort, type EffortLevel } from "@/mission/router";

/**
 * Agent presets (docs/design/agent-presets.md): an agent terminal's harness set up in advance, per repo (a dummyPlane
 * project). Only the user writes one: they live in dummyPlane's database (`presetsKey`), never in the repo nor in
 * `~/.claude`. Not the team presets of `@/presets`, which save a team's shape.
 */

/** The CLIs a preset can run, from the capability table: the ones that take a part of one (`parts.ts`). */
export type PresetAgent = AgentId;
export const PRESET_AGENTS: readonly PresetAgent[] = presetAgents();

/**
 * An MCP server the preset brings itself (stdio), not one installed on the machine: at launch it goes into the
 * session's own `--mcp-config` file beside the picked ones, nothing written anywhere else. Its name wins over an
 * installed server of the same name. Left out, and listed missing (`commandNotFound`), when `command` is not on the PATH.
 * On Windows a command that is a batch file on the PATH (`npx.cmd`) is written as `cmd /c <command> …`. In `args` and
 * `env` values, `{tmp}` stands for a folder of dummyPlane's own, `<OS temp>/dummyplane/<preset id>`, never in the repo.
 */
export interface CarriedMcpServer {
  /** The server's name: its tools are `mcp__<name>__…`. Never `dummyplane` nor `claude-in-chrome` (`RESERVED_SERVER_NAMES`). */
  name: string;
  /** A program on the PATH (`npx`) or a full path. */
  command: string;
  args: string[];
  env: Record<string, string>;
}

/** Names a carried server cannot take: dummyPlane's own server, and Claude in Chrome (switched by `--chrome`). */
export const RESERVED_SERVER_NAMES = ["dummyplane", "claude-in-chrome"] as const;

export const isReservedServerName = (name: string): boolean => (RESERVED_SERVER_NAMES as readonly string[]).includes(name.trim().toLowerCase());

/**
 * One preset. Each list is a FIXED SET of what is on: anything not named, installed later included, is off.
 * Names are the edit panel's ids (`ExtensionItem.id`): a skill or subagent name, a plugin's `name@marketplace`, an
 * MCP server's name. A plugin's own skills and MCP servers follow their plugin and are not listed here.
 */
export interface AgentPreset {
  id: string;
  /** Unique in its project, whatever the case: `spawn_agent(preset)` names it. */
  name: string;
  /**
   * What it is for and when to use it, in one line: the list's second line, the pop-up's, spawn_agent's. Optional so a
   * preset saved before it existed, or written by hand, still reads; `readAgentPreset` leaves it out when empty. Empty, the
   * first line of its instructions stands in for it (`presetPurpose`). Changes no launch (`presetFingerprint`).
   */
  description?: string;
  agent: PresetAgent;
  /** A model id or alias; null: the terminal launches on what it would without a preset (the router, its settings). */
  model: string | null;
  /** The CLI's effort flag; null: its own. */
  effort: EffortLevel | null;
  /** The permission modes terminals already have (`--permission-mode` on Claude); null: the CLI as the user set it up. */
  permission: Permission | null;
  skills: string[];
  plugins: string[];
  mcpServers: string[];
  subagents: string[];
  carriedMcpServers: CarriedMcpServer[];
  /** Added to the session's system prompt (`--append-system-prompt-file`); "" for none. */
  instructions: string;
}

/** What `create` takes: a name, the rest defaulting to an empty preset (nothing on, the router decides). */
export type AgentPresetInput = Partial<Omit<AgentPreset, "id">> & { name: string };

/** What `update` takes: any field but the id. */
export type AgentPresetPatch = Partial<Omit<AgentPreset, "id">>;

/** One project's presets, as saved under `presetsKey(projectId)`. */
export interface ProjectPresets {
  presets: AgentPreset[];
  /** The preset a new terminal of the project starts from (`withDefaultPreset`); null: none. */
  defaultId: string | null;
  /** The preset a sub-agent opened without lists nor preset gets (card 4's `spawn_agent`); null: none. */
  subagentDefaultId: string | null;
}

export const EMPTY_PROJECT_PRESETS: ProjectPresets = { presets: [], defaultId: null, subagentDefaultId: null };

/** The settings key of a project's presets, like `command.history.<project>`: per project, never per folder. */
export const presetsKey = (projectId: string) => `agentPresets.${projectId}`;

/** What of a preset a launch could not give. `preset`: the terminal's preset itself is gone (deleted). */
export type PresetMissingKind = "skill" | "plugin" | "mcpServer" | "subagent" | "preset";

/**
 * Why. `notInstalled`: nothing of that name in this folder and profile. `notApproved`: a project's MCP server the
 * user has not approved (only the user lets it run). `needsPluginSetup`: a plugin's MCP server whose definition needs a
 * setting only Claude fills: the plugin is on, that server left out. `commandNotFound`: a carried server's command is not
 * on the PATH (`detail` names it). `reservedName`: a carried server named like dummyPlane's own or Claude in Chrome.
 * `presetDeleted`: the terminal's preset was deleted; it launched without one.
 */
export type PresetMissingReason = "notInstalled" | "notApproved" | "needsPluginSetup" | "commandNotFound" | "reservedName" | "presetDeleted";

/** One item a terminal's preset names and its launch went without. Mirrors Rust's `presets::Missing`. */
export interface PresetMissing {
  kind: PresetMissingKind;
  name: string;
  reason: PresetMissingReason;
  /** What the reason is about: the command not found. */
  detail?: string;
}

/** A preset's description at most: one line, read in a list. */
export const MAX_DESCRIPTION = 200;

/**
 * What a preset is for, in one line: its description, else the first line of its instructions that says something
 * (a heading's `#` or a list's `-` taken off), else "". The Settings list, the Presets pop-up and spawn_agent's
 * description show it.
 */
export function presetPurpose(preset: Pick<AgentPreset, "description" | "instructions">): string {
  const own = preset.description?.trim();
  if (own) return own;
  const first = preset.instructions.split(/\r?\n/).find((line) => line.trim()) ?? "";
  return first
    .replace(/^\s*(?:#+|[-*]|\d+[.)])\s+/, "")
    .replace(/\s+/g, " ")
    .trim();
}

const MISSING_KINDS = new Set<string>(["skill", "plugin", "mcpServer", "subagent", "preset"]);
const MISSING_REASONS = new Set<string>(["notInstalled", "notApproved", "needsPluginSetup", "commandNotFound", "reservedName", "presetDeleted"]);
const PERMISSIONS = new Set<string>(["ask", "edits", "work"]);

/** Distinct trimmed names, blanks dropped; anything but a list is none. */
export function readNames(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter((v): v is string => typeof v === "string").map((v) => v.trim()).filter(Boolean))];
}

function readEnv(raw: unknown): Record<string, string> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
  return Object.fromEntries(Object.entries(raw).filter(([key, value]) => key.trim() !== "" && typeof value === "string")) as Record<string, string>;
}

/** A stored carried server, checked; undefined without a name or a command. */
export function readCarriedServer(raw: unknown): CarriedMcpServer | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  const name = typeof r.name === "string" ? r.name.trim() : "";
  const command = typeof r.command === "string" ? r.command.trim() : "";
  if (!name || !command) return undefined;
  const args = Array.isArray(r.args) ? r.args.filter((v): v is string => typeof v === "string") : [];
  return { name, command, args, env: readEnv(r.env) };
}

/** A stored preset, checked; undefined without an id or a name, or on an agent this version does not run. */
export function readAgentPreset(raw: unknown): AgentPreset | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === "string" ? r.id.trim() : "";
  const name = typeof r.name === "string" ? r.name.trim() : "";
  const agent = r.agent ?? "claude";
  if (!id || !name || !(PRESET_AGENTS as readonly unknown[]).includes(agent)) return undefined;
  const servers = Array.isArray(r.carriedMcpServers) ? r.carriedMcpServers.map(readCarriedServer).filter((s): s is CarriedMcpServer => s !== undefined) : [];
  // One server per name: the first one kept.
  const seen = new Set<string>();
  const carriedMcpServers = servers.filter((s) => !seen.has(s.name.toLowerCase()) && seen.add(s.name.toLowerCase()));
  // One line: a newline typed or pasted elsewhere is a space here. None is no key at all, so a preset saved before it
  // existed reads back as it was.
  const description = typeof r.description === "string" ? r.description.replace(/\s+/g, " ").trim().slice(0, MAX_DESCRIPTION) : "";
  return {
    id,
    name,
    ...(description ? { description } : {}),
    agent: agent as PresetAgent,
    model: typeof r.model === "string" && r.model.trim() ? r.model.trim() : null,
    effort: readEffort(r.effort) ?? null,
    permission: typeof r.permission === "string" && PERMISSIONS.has(r.permission) ? (r.permission as Permission) : null,
    skills: readNames(r.skills),
    plugins: readNames(r.plugins),
    mcpServers: readNames(r.mcpServers),
    subagents: readNames(r.subagents),
    carriedMcpServers,
    instructions: typeof r.instructions === "string" ? r.instructions : "",
  };
}

/**
 * A project's stored presets, checked, and how much of them the read left out (as `historyLeftOut` says it): `some`
 * when a preset did not read (or repeated another's id or name), `all` when the value is not presets at all.
 */
export function readProjectPresets(raw: unknown): { value: ProjectPresets; leftOut: "none" | "some" | "all" } {
  if (raw === null || raw === undefined) return { value: { ...EMPTY_PROJECT_PRESETS, presets: [] }, leftOut: "none" };
  if (typeof raw !== "object" || Array.isArray(raw) || !Array.isArray((raw as Record<string, unknown>).presets)) {
    return { value: { ...EMPTY_PROJECT_PRESETS, presets: [] }, leftOut: "all" };
  }
  const r = raw as Record<string, unknown>;
  const stored = r.presets as unknown[];
  const ids = new Set<string>();
  const names = new Set<string>();
  const presets: AgentPreset[] = [];
  for (const entry of stored) {
    const preset = readAgentPreset(entry);
    if (!preset || ids.has(preset.id) || names.has(preset.name.toLowerCase())) continue;
    ids.add(preset.id);
    names.add(preset.name.toLowerCase());
    presets.push(preset);
  }
  const pointer = (value: unknown) => (typeof value === "string" && ids.has(value) ? value : null);
  const leftOut = presets.length === stored.length ? "none" : presets.length === 0 ? "all" : "some";
  return { value: { presets, defaultId: pointer(r.defaultId), subagentDefaultId: pointer(r.subagentDefaultId) }, leftOut };
}

/** A stored missing list, checked; undefined when it names nothing. */
export function readPresetMissing(raw: unknown): PresetMissing[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const list = raw.flatMap((entry): PresetMissing[] => {
    if (typeof entry !== "object" || entry === null) return [];
    const r = entry as Record<string, unknown>;
    if (typeof r.kind !== "string" || !MISSING_KINDS.has(r.kind) || typeof r.name !== "string" || typeof r.reason !== "string" || !MISSING_REASONS.has(r.reason)) return [];
    const item: PresetMissing = { kind: r.kind as PresetMissingKind, name: r.name, reason: r.reason as PresetMissingReason };
    if (typeof r.detail === "string" && r.detail) item.detail = r.detail;
    return [item];
  });
  return list.length ? list : undefined;
}
